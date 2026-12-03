"""Detection accuracy of the AI fuel service on synthetic fleet data.

Usage (from the project root):
    python eval/fuel_eval.py ai-fuel-service

Builds six months of normal fill-ups for six vehicles (fixed seed), then:

1. Clean run: analyses the untouched history and counts how many clean
   records are flagged (false alarms).
2. Planted run: plants known problems into the same history (10 of each
   fill-up problem, plus sustained over-consumption on two vehicles),
   analyses it again, and reports how many of each planted problem were
   detected and how many untouched records were flagged.

A planted fill-up problem counts as detected when the service reports that
exact type on that exact fuel record. Over-consumption counts as detected
when the vehicle gets a HIGH_CONSUMPTION, CONSUMPTION_OUTLIER or
EFFICIENCY_DRIFT finding inside the drift window.
"""
import random
import sys
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

SERVICE_DIR = Path(sys.argv[1] if len(sys.argv) > 1 else "ai-fuel-service").resolve()
sys.path.insert(0, str(SERVICE_DIR))

from app.analyzer import analyze  # noqa: E402
from app.contract import AnalyzeRequest  # noqa: E402

SEED = 20261201
PER_PROBLEM = 10
START = datetime(2026, 6, 1, 5, 0, tzinfo=timezone.utc)      # 08:00 in Nairobi
GENERATED = START + timedelta(days=183)
DRIFT_DAYS = 30
DRIFT_FACTOR = 1.7

VEHICLES = [
    {"id": 1, "licensePlate": "KDA 412B", "fuelType": "DIESEL", "tankCapacityLitres": 200, "expectedConsumptionL100km": 24},
    {"id": 2, "licensePlate": "KDB 118C", "fuelType": "DIESEL", "tankCapacityLitres": 150, "expectedConsumptionL100km": 18},
    {"id": 3, "licensePlate": "KCZ 905M", "fuelType": "DIESEL", "tankCapacityLitres": 150, "expectedConsumptionL100km": 19},
    {"id": 4, "licensePlate": "KDC 330A", "fuelType": "DIESEL", "tankCapacityLitres": 250, "expectedConsumptionL100km": 28},
    {"id": 5, "licensePlate": "KDE 271K", "fuelType": "DIESEL", "tankCapacityLitres": 70, "expectedConsumptionL100km": 12},
    {"id": 6, "licensePlate": "KCX 777P", "fuelType": "DIESEL", "tankCapacityLitres": 300, "expectedConsumptionL100km": 33},
]
DRIFT_VEHICLES = {4, 6}
STATIONS = ["Rubis Westlands", "TotalEnergies Ngong Road", "Shell Langata Road", "Ola Energy Jogoo Road"]


def history(rng, drift=False):
    """Normal fill-ups every ~2 days; with drift, DRIFT_VEHICLES burn
    DRIFT_FACTOR times more over the last DRIFT_DAYS."""
    records, next_id = [], 1
    for v in VEHICLES:
        odometer = 30_000 + v["id"] * 12_000
        t = START + timedelta(hours=v["id"])
        while t < GENERATED - timedelta(hours=6):
            km = rng.uniform(300, 420)
            odometer += round(km)
            factor = DRIFT_FACTOR if drift and v["id"] in DRIFT_VEHICLES and t >= GENERATED - timedelta(days=DRIFT_DAYS) else 1.0
            litres = round(km * v["expectedConsumptionL100km"] / 100 * rng.uniform(0.94, 1.06) * factor, 1)
            price = round(rng.uniform(182, 192), 2)
            records.append({
                "id": next_id, "vehicleId": v["id"], "driverId": 100 + v["id"], "litres": litres,
                "pricePerLitre": price, "totalCost": round(litres * price, 2), "odometer": odometer,
                "station": rng.choice(STATIONS), "filledAt": t, "source": "MANUAL",
            })
            next_id += 1
            # Next fill-up two days later, during working hours (06:00-19:00
            # in Nairobi, i.e. 03:00-16:00 UTC), so times do not drift into
            # the night over six months.
            day = (t + timedelta(days=2)).replace(hour=0, minute=0, second=0, microsecond=0)
            t = day + timedelta(hours=3, minutes=rng.randint(0, 13 * 60))
    return records


def plant(records, rng):
    """Plants PER_PROBLEM of each fill-up problem on well-separated records.
    Returns {fuelRecordId: problemType}."""
    by_vehicle = defaultdict(list)
    for r in records:
        by_vehicle[r["vehicleId"]].append(r)
    # Candidates: not a vehicle's first two fills, outside the drift window,
    # at least 4 fills away from any other planted record.
    cutoff = GENERATED - timedelta(days=DRIFT_DAYS + 5)
    candidates = [r for rows in by_vehicle.values() for i, r in enumerate(rows) if i >= 2 and r["filledAt"] < cutoff]
    rng.shuffle(candidates)
    index = {r["id"]: (r["vehicleId"], i) for rows in by_vehicle.values() for i, r in enumerate(rows)}
    taken, chosen = set(), []
    for r in candidates:
        v, i = index[r["id"]]
        if any((v, j) in taken for j in range(i - 4, i + 5)):
            continue
        taken.add((v, i))
        chosen.append(r)
        if len(chosen) == PER_PROBLEM * 6:
            break

    planted, next_id = {}, max(r["id"] for r in records) + 1
    problems = ["OVER_TANK_CAPACITY", "ODOMETER_ROLLBACK", "DUPLICATE_ENTRY", "RAPID_REFILL", "PRICE_OUTLIER", "COST_MISMATCH"]
    tank = {v["id"]: v["tankCapacityLitres"] for v in VEHICLES}
    for k, r in enumerate(chosen):
        problem = problems[k // PER_PROBLEM]
        prev = by_vehicle[r["vehicleId"]][index[r["id"]][1] - 1]
        if problem == "OVER_TANK_CAPACITY":
            r["litres"] = round(tank[r["vehicleId"]] * rng.uniform(1.15, 1.4), 1)
            r["totalCost"] = round(r["litres"] * r["pricePerLitre"], 2)
            planted[r["id"]] = problem
        elif problem == "ODOMETER_ROLLBACK":
            r["odometer"] = prev["odometer"] - rng.randint(150, 900)
            planted[r["id"]] = problem
        elif problem == "PRICE_OUTLIER":
            r["pricePerLitre"] = round(r["pricePerLitre"] * rng.uniform(1.25, 1.45), 2)
            r["totalCost"] = round(r["litres"] * r["pricePerLitre"], 2)
            planted[r["id"]] = problem
        elif problem == "COST_MISMATCH":
            r["totalCost"] = round(r["totalCost"] * rng.uniform(1.08, 1.25), 2)
            planted[r["id"]] = problem
        elif problem == "DUPLICATE_ENTRY":
            dup = {**r, "id": next_id, "filledAt": r["filledAt"] + timedelta(minutes=rng.randint(2, 8))}
            records.append(dup)
            planted[next_id] = problem
            next_id += 1
        elif problem == "RAPID_REFILL":
            extra = {**r, "id": next_id, "filledAt": r["filledAt"] + timedelta(minutes=rng.randint(40, 150)),
                     "odometer": r["odometer"] + rng.randint(3, 15),
                     "litres": round(tank[r["vehicleId"]] * rng.uniform(0.3, 0.5), 1)}
            extra["totalCost"] = round(extra["litres"] * extra["pricePerLitre"], 2)
            records.append(extra)
            planted[next_id] = problem
            next_id += 1
    return planted


def run(records):
    payload = {
        "contractVersion": "1.0", "organizationId": 1, "generatedAt": GENERATED.isoformat(), "vehicles": VEHICLES,
        "fuelRecords": [{**r, "filledAt": r["filledAt"].isoformat()} for r in records],
    }
    return analyze(AnalyzeRequest.model_validate(payload))


def main():
    print(f"AI fuel service: {SERVICE_DIR}")
    print(f"Fleet: {len(VEHICLES)} vehicles, {(GENERATED - START).days} days, fill-ups every ~2 days, seed {SEED}\n")

    # 1. Clean run ---------------------------------------------------------
    clean = history(random.Random(SEED))
    findings = run(clean)
    flagged = {a.fuelRecordId for a in findings if a.fuelRecordId is not None}
    print("Clean run (nothing planted)")
    print(f"  records analysed: {len(clean)}")
    print(f"  findings: {len(findings)}")
    print(f"  clean records flagged: any severity={len(flagged)}\n")

    # 2. Planted run -------------------------------------------------------
    rng = random.Random(SEED)
    records = history(rng, drift=True)
    planted = plant(records, random.Random(SEED + 1))
    findings = run(records)
    hit_types = defaultdict(set)
    for a in findings:
        if a.fuelRecordId is not None:
            hit_types[a.fuelRecordId].add(a.type)

    print("Planted run")
    print(f"  records analysed: {len(records)} ({len(planted)} with a planted problem)")
    detected = Counter()
    for rid, problem in planted.items():
        if problem in hit_types.get(rid, set()):
            detected[problem] += 1
    for problem in ["OVER_TANK_CAPACITY", "ODOMETER_ROLLBACK", "DUPLICATE_ENTRY", "RAPID_REFILL", "PRICE_OUTLIER", "COST_MISMATCH"]:
        print(f"  {problem:<20} detected {detected[problem]:>2} / {PER_PROBLEM}")

    window = GENERATED - timedelta(days=DRIFT_DAYS)
    in_window = {r["id"] for r in records if r["vehicleId"] in DRIFT_VEHICLES and r["filledAt"] >= window}
    drift_hits = {a.vehicleId for a in findings
                  if a.type in {"HIGH_CONSUMPTION", "CONSUMPTION_OUTLIER", "EFFICIENCY_DRIFT"}
                  and a.vehicleId in DRIFT_VEHICLES and (a.fuelRecordId is None or a.fuelRecordId in in_window)}
    print(f"  {'OVER_CONSUMPTION':<20} detected {len(drift_hits):>2} / {len(DRIFT_VEHICLES)} vehicles "
          f"(+{DRIFT_FACTOR - 1:.0%} for {DRIFT_DAYS} days)")

    untouched_flagged = [rid for rid in hit_types if rid not in planted and rid not in in_window]
    # A planted record also changes the comparison for the fill-up right after it.
    after_planted = set()
    by_vehicle = defaultdict(list)
    for r in sorted(records, key=lambda r: (r["vehicleId"], r["filledAt"])):
        by_vehicle[r["vehicleId"]].append(r["id"])
    for ids in by_vehicle.values():
        for i, rid in enumerate(ids[:-1]):
            if rid in planted:
                after_planted.add(ids[i + 1])
    knock_on = [rid for rid in untouched_flagged if rid in after_planted]
    print(f"  untouched records flagged: any severity={len(untouched_flagged)} "
          f"({len(knock_on)} of them are the fill-up right after a planted one)")


if __name__ == "__main__":
    main()
