"""A small race to test the catalog against."""

from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy.orm import Session

from mltrail.db.models import ControlPoint, Event, Race, Result, ResultStatus, TimingPoint


@dataclass
class Seeded:
    event: Event
    race: Race
    points: list[ControlPoint]
    results: dict[str, Result]


def seed_race(db: Session) -> Seeded:
    event = Event(code="utmb", year=2024, name="UTMB Mont-Blanc", country="France")
    other = Event(code="tor", year=2023, name="Tor des Géants", country="Italy")
    db.add_all([event, other])
    db.flush()
    race = Race(
        event_id=event.id,
        code="ccc",
        name="CCC",
        distance_km=100,
        elevation_gain_m=6000,
        elevation_loss_m=6100,
        start_at=datetime(2024, 8, 30, 9, tzinfo=UTC),
    )
    db.add(race)
    db.add(Race(event_id=other.id, code="330", name="Tor 330", distance_km=330))
    db.flush()
    points = [
        ControlPoint(
            race_id=race.id,
            seq=1,
            code="start",
            name="Courmayeur",
            distance_km=0,
            elevation_gain_m=0,
            elevation_loss_m=0,
        ),
        ControlPoint(
            race_id=race.id,
            seq=2,
            code="a",
            name="Bertone",
            distance_km=10,
            elevation_gain_m=1000,
            elevation_loss_m=200,
        ),
        ControlPoint(
            race_id=race.id,
            seq=3,
            code="b",
            name="Champex",
            distance_km=30,
            elevation_gain_m=2000,
            elevation_loss_m=1500,
        ),
        ControlPoint(
            race_id=race.id,
            seq=4,
            code="finish",
            name="Chamonix",
            distance_km=100,
            elevation_gain_m=6000,
            elevation_loss_m=6100,
        ),
    ]
    db.add_all(points)
    runners = {
        "1": Result(
            race_id=race.id,
            bib="1",
            surname="GARCÍA",
            name="José",
            sex="M",
            category="SE-M",
            position=1,
            status=ResultStatus.FINISHED,
            finish_seconds=20 * 3600,
        ),
        "2": Result(
            race_id=race.id,
            bib="2",
            surname="MÜLLER",
            name="Anna",
            sex="F",
            category="SE-F",
            position=2,
            status=ResultStatus.FINISHED,
            finish_seconds=24 * 3600,
        ),
        "3": Result(
            race_id=race.id,
            bib="3",
            surname="DUPONT",
            name="Marie",
            sex="F",
            category="V1-F",
            status=ResultStatus.DNF,
        ),
        "4": Result(
            race_id=race.id,
            bib="4",
            surname="HIDDEN",
            name="Person",
            sex="M",
            category="SE-M",
            position=3,
            status=ResultStatus.FINISHED,
            finish_seconds=30 * 3600,
            hidden=True,
        ),
    }
    db.add_all(runners.values())
    db.flush()
    passages: dict[str, list[int | None]] = {
        "1": [0, 3600, None, 20 * 3600],  # missing at b: interpolated
        "2": [600, 4800, 3 * 3600 * 2, 24 * 3600],  # left in a later wave
        "3": [0, 5000, None, None],  # stopped after a
        "4": [0, 6000, 30000, 30 * 3600],
    }
    for bib, times in passages.items():
        for cp, elapsed in zip(points, times, strict=True):
            if elapsed is not None:
                db.add(
                    TimingPoint(
                        result_id=runners[bib].id, control_point_id=cp.id, elapsed_seconds=elapsed
                    )
                )
    db.flush()
    return Seeded(event=event, race=race, points=points, results=runners)
