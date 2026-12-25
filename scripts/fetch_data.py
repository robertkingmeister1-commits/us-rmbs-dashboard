#!/usr/bin/env python3
"""
Fetch daily US Treasury & Mortgage market data from the Federal Reserve FRED API
and write formatted dashboard JSON to data/market_data.json.

Required environment variable:
    FRED_API_KEY: Your personal FRED API key (https://fred.stlouisfed.org/docs/api/api_key.html)

Usage:
    export FRED_API_KEY="your_fred_api_key"
    python3 scripts/fetch_data.py
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

FRED_OBSERVATIONS_URL = "https://api.stlouisfed.org/fred/series/observations"
ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_FILE = ROOT_DIR / "data" / "market_data.json"


def fetch_fred_series(
    series_id: str,
    api_key: str,
    observation_start: str,
    timeout: int = 20,
) -> List[Tuple[str, float]]:
    """Fetch valid (date, float_value) observations sorted chronologically."""
    params = urllib.parse.urlencode(
        {
            "series_id": series_id,
            "api_key": api_key,
            "file_type": "json",
            "observation_start": observation_start,
            "sort_order": "asc",
        }
    )
    url = f"{FRED_OBSERVATIONS_URL}?{params}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "US-RMBS-Analytics-Dashboard/1.0 (+https://github.com)",
            "Accept": "application/json",
        },
    )

    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"FRED HTTP {exc.code} for {series_id}: {body}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"FRED network error for {series_id}: {exc.reason}") from exc

    if "error_message" in payload:
        raise RuntimeError(f"FRED API error for {series_id}: {payload['error_message']}")

    observations: List[Tuple[str, float]] = []
    for row in payload.get("observations", []):
        raw_val = row.get("value", "")
        obs_date = row.get("date", "")
        if not obs_date or raw_val in ("", ".", None):
            continue
        try:
            observations.append((obs_date, float(raw_val)))
        except ValueError:
            continue

    if not observations:
        raise RuntimeError(f"No valid FRED observations returned for {series_id}")

    observations.sort(key=lambda item: item[0])
    return observations


def find_nearest_on_or_before(
    series: List[Tuple[str, float]], target_date: str
) -> Optional[Tuple[str, float]]:
    """Return the latest (date, value) whose date <= target_date."""
    result: Optional[Tuple[str, float]] = None
    for obs_date, val in series:
        if obs_date <= target_date:
            result = (obs_date, val)
        else:
            break
    return result


def find_yoy_observation(
    series: List[Tuple[str, float]], latest_date_str: str
) -> Optional[Tuple[str, float]]:
    """Find the observation closest to 365 days prior to latest_date_str."""
    latest_dt = date.fromisoformat(latest_date_str)
    target_dt = latest_dt - timedelta(days=365)
    best: Optional[Tuple[str, float]] = None
    best_diff = 999999
    for obs_date, val in series:
        diff = abs((date.fromisoformat(obs_date) - target_dt).days)
        if diff < best_diff:
            best_diff = diff
            best = (obs_date, val)
    return best if best_diff <= 35 else None


def build_aligned_history(
    mortgage_series: List[Tuple[str, float]],
    dgs10_series: List[Tuple[str, float]],
    lookback_days: int = 370,
) -> Dict[str, List[Any]]:
    """Align weekly 30Y mortgage observations with 10Y Treasury yields and spread."""
    latest_m30_dt = date.fromisoformat(mortgage_series[-1][0])
    cutoff_str = (latest_m30_dt - timedelta(days=lookback_days)).isoformat()

    labels: List[str] = []
    dates: List[str] = []
    mortgage30y: List[float] = []
    ust10y: List[float] = []
    spread_bps: List[int] = []

    for obs_date, m30_val in mortgage_series:
        if obs_date < cutoff_str:
            continue
        matched_dgs10 = find_nearest_on_or_before(dgs10_series, obs_date)
        if matched_dgs10 is None:
            continue
        dgs10_val = matched_dgs10[1]
        spread = round((m30_val - dgs10_val) * 100)

        labels.append(obs_date[2:])  # YY-MM-DD
        dates.append(obs_date)
        mortgage30y.append(round(m30_val, 2))
        ust10y.append(round(dgs10_val, 3))
        spread_bps.append(spread)

    return {
        "labels": labels,
        "dates": dates,
        "mortgage30Y": mortgage30y,
        "ust10Y": ust10y,
        "spreadBps": spread_bps,
    }


def load_existing_data() -> Dict[str, Any]:
    if DATA_FILE.exists():
        with DATA_FILE.open("r", encoding="utf-8") as fh:
            return json.load(fh)
    raise FileNotFoundError(
        f"Baseline data file not found at {DATA_FILE}. Please ensure data/market_data.json exists."
    )


def main() -> int:
    api_key = os.environ.get("FRED_API_KEY", "").strip()
    if not api_key:
        print(
            "ERROR: Environment variable FRED_API_KEY is not set.\n"
            "Set it before running, e.g.:\n"
            "  export FRED_API_KEY='your_fred_api_key'\n"
            "  python3 scripts/fetch_data.py",
            file=sys.stderr,
        )
        return 1

    today_utc = datetime.now(timezone.utc)
    start_450d = (today_utc.date() - timedelta(days=450)).isoformat()
    start_60d = (today_utc.date() - timedelta(days=60)).isoformat()
    start_180d = (today_utc.date() - timedelta(days=180)).isoformat()

    print("Fetching required FRED series: DGS10, MORTGAGE30US, DGS2...")
    dgs10_obs = fetch_fred_series("DGS10", api_key, start_450d)
    m30_obs = fetch_fred_series("MORTGAGE30US", api_key, start_450d)
    dgs2_obs = fetch_fred_series("DGS2", api_key, start_60d)

    # Optional enrichment series for the Treasury curve & macro unemployment panel
    optional_series_map: Dict[str, Tuple[str, Optional[Tuple[str, float]]]] = {}
    for sid, start_str in (
        ("DGS5", start_60d),
        ("DGS7", start_60d),
        ("DGS30", start_60d),
        ("MORTGAGE15US", start_60d),
        ("UNRATE", start_180d),
    ):
        try:
            obs = fetch_fred_series(sid, api_key, start_str)
            optional_series_map[sid] = (obs[-1][0], obs[-1])
        except Exception as exc:
            print(f"WARN: Optional FRED series {sid} skipped ({exc})", file=sys.stderr)

    # Latest required readings
    dgs10_date, dgs10_val = dgs10_obs[-1]
    dgs10_prev_val = dgs10_obs[-2][1] if len(dgs10_obs) >= 2 else dgs10_val
    dgs10_daily_chg_bps = round((dgs10_val - dgs10_prev_val) * 100, 1)

    dgs2_date, dgs2_val = dgs2_obs[-1]

    m30_date, m30_val = m30_obs[-1]
    m30_prev_val = m30_obs[-2][1] if len(m30_obs) >= 2 else m30_val
    m30_weekly_chg_bps = round((m30_val - m30_prev_val) * 100)

    yoy_obs = find_yoy_observation(m30_obs, m30_date)
    m30_yoy_chg_bps = round((m30_val - yoy_obs[1]) * 100) if yoy_obs else 0

    spread_30y_10y_bps = round((m30_val - dgs10_val) * 100)
    as_of_date = max(dgs10_date, dgs2_date, m30_date)

    # Load existing JSON to preserve non-FRED datasets (TBA stack, issuance, credit)
    data = load_existing_data()

    # 1. Update metadata
    data.setdefault("metadata", {})
    data["metadata"]["asOfDate"] = as_of_date
    data["metadata"]["updatedAt"] = today_utc.strftime("%Y-%m-%dT%H:%M:%SZ")
    data["metadata"]["dataStatus"] = "live-fred"
    data["metadata"]["sources"] = "FRED (DGS10 / DGS2 / MORTGAGE30US) / Freddie Mac / MBA / Urban Institute"
    data["metadata"]["fredSeriesDates"] = {
        "DGS10": dgs10_date,
        "DGS2": dgs2_date,
        "MORTGAGE30US": m30_date,
    }

    # 2. Update KPIs
    data.setdefault("kpis", {})
    data["kpis"]["mortgage30y"] = {
        "value": round(m30_val, 2),
        "weeklyChangeBps": m30_weekly_chg_bps,
        "yoyChangeBps": m30_yoy_chg_bps,
        "asOfDate": m30_date,
    }
    data["kpis"]["ust10y"] = {
        "value": round(dgs10_val, 3),
        "dailyChangeBps": dgs10_daily_chg_bps,
        "ust2y": round(dgs2_val, 3),
        "asOfDate": dgs10_date,
    }
    existing_avg = data["kpis"].get("mortgageTreasurySpread", {}).get("historicalAvgBps", 170)
    data["kpis"]["mortgageTreasurySpread"] = {
        "valueBps": spread_30y_10y_bps,
        "historicalAvgBps": existing_avg,
    }

    # 3. Update 1Y historical series for Chart A
    history = build_aligned_history(m30_obs, dgs10_obs, lookback_days=370)
    if history["labels"]:
        data["ratesHistory"] = history

    # 4. Update Yield Curve & Mortgage Products for Chart B
    live_series_values: Dict[str, float] = {
        "DGS2": round(dgs2_val, 3),
        "DGS10": round(dgs10_val, 3),
        "MORTGAGE30US": round(m30_val, 2),
    }
    for sid in ("DGS5", "DGS7", "DGS30", "MORTGAGE15US"):
        if sid in optional_series_map and optional_series_map[sid][1]:
            live_series_values[sid] = round(optional_series_map[sid][1][1], 3)

    curve_section = data.setdefault("yieldCurveAndProducts", {})
    curve_section["asOfDate"] = as_of_date
    for item in curve_section.get("items", []):
        series_code = item.get("series")
        if series_code and series_code in live_series_values:
            item["value"] = live_series_values[series_code]
        elif "spreadVs30y" in item:
            item["value"] = round(m30_val + float(item["spreadVs30y"]), 2)

    # 5. Update optional UNRATE in creditAndMacro
    if "UNRATE" in optional_series_map and optional_series_map["UNRATE"][1]:
        unrate_date, unrate_val = optional_series_map["UNRATE"][1]
        data.setdefault("creditAndMacro", {})
        data["creditAndMacro"]["unemploymentRate"] = round(unrate_val, 1)
        data["creditAndMacro"]["unemploymentDate"] = unrate_date[:7]

    # Write atomically
    DATA_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp_file = DATA_FILE.with_suffix(".json.tmp")
    with tmp_file.open("w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    tmp_file.replace(DATA_FILE)

    print(
        f"Updated {DATA_FILE} successfully!\n"
        f"  As-Of Date    : {as_of_date}\n"
        f"  DGS10 (10Y)   : {dgs10_val:.3f}% (daily {dgs10_daily_chg_bps:+.1f} bps, date {dgs10_date})\n"
        f"  DGS2  (2Y)    : {dgs2_val:.3f}% (date {dgs2_date})\n"
        f"  MORTGAGE30US  : {m30_val:.2f}% (weekly {m30_weekly_chg_bps:+d} bps, YoY {m30_yoy_chg_bps:+d} bps, date {m30_date})\n"
        f"  30Y-10Y Spread: {spread_30y_10y_bps} bps\n"
        f"  History Points: {len(data['ratesHistory']['labels'])}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
