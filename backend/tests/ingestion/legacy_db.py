"""A small SQLite database with the legacy schema and its known quirks."""

import json
import sqlite3
from pathlib import Path

from pwdlib.hashers.bcrypt import BcryptHasher

LEGACY_PASSWORD = "legacy password 1"

SCHEMA = """
CREATE TABLE users (user_id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL,
  email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, last_login TEXT);
CREATE TABLE events (event_id INTEGER PRIMARY KEY, code TEXT, name TEXT, year TEXT, country TEXT);
CREATE TABLE races (race_id TEXT, event_id INTEGER, race_name TEXT, distance REAL,
  elevation_pos INTEGER, elevation_neg INTEGER, departure_datetime TEXT, results_filepath TEXT,
  cat_needs_backfill INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (race_id, event_id));
CREATE TABLE results (race_id TEXT, event_id INTEGER, position INTEGER, cat_position INTEGER,
  full_cat_position INTEGER, bib TEXT, surname TEXT, name TEXT, sex_category TEXT,
  full_category TEXT, time TEXT, PRIMARY KEY (race_id, event_id, bib));
CREATE TABLE control_points (control_point_id INTEGER PRIMARY KEY, event_id INTEGER,
  race_id INTEGER, code TEXT, name TEXT, distance REAL, elevation_pos INTEGER,
  elevation_neg INTEGER, UNIQUE (event_id, race_id, code));
CREATE TABLE timing_points (timing_point_id INTEGER PRIMARY KEY, control_point_id INTEGER,
  race_id TEXT, event_id INTEGER, bib TEXT, time TEXT, UNIQUE (control_point_id, bib));
CREATE TABLE user_results (user_id INTEGER, event_id INTEGER, race_id TEXT, bib TEXT,
  include_in_training INTEGER NOT NULL DEFAULT 1, added_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, event_id, race_id, bib));
CREATE TABLE models (model_id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'succeeded', is_active INTEGER NOT NULL DEFAULT 0,
  algorithm TEXT NOT NULL, feature_schema_version INTEGER NOT NULL, hyperparams TEXT,
  metrics TEXT, training_set TEXT NOT NULL, library_versions TEXT, artifact BLOB NOT NULL,
  artifact_sha256 TEXT NOT NULL, artifact_format TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
"""


def build(path: Path) -> Path:
    db = sqlite3.connect(path)
    db.executescript(SCHEMA)
    db.executemany(
        "INSERT INTO events VALUES (?, ?, ?, ?, ?)",
        [
            (10, "utmb", "UTMB Mont-Blanc", "2024", "France"),
            (11, "tor", "Tor des Géants", "2023", ""),
        ],
    )
    db.executemany(
        "INSERT INTO races VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            # elevation_neg duplicates elevation_pos: the legacy loader bug.
            ("ccc", 10, "CCC", 100.123, 6000, 6000, "2024-08-30 09:00:00", "x.csv", 1),
            ("1", 11, "Tor 330", 330.0, 24000, 24000, "2023-09-10 10:00:00", "y.csv", 0),
            # A start time without a date (templiers 2016), and a race nobody ran.
            ("empty", 11, "Tor Kids", 5.0, 100, 100, "05:59:55", "z.csv", 0),
        ],
    )
    db.executemany(
        "INSERT INTO control_points VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [
            (101, 10, "ccc", "Start", "Courmayeur", 0.0, 0, 0),
            (102, 10, "ccc", "Champex", "Champex-Lac", 30.5, 2000, -1500),
            (103, 10, "ccc", "Finish", "Chamonix", 100.123, 6000, -6100),
            # race_id stored as an integer although races.race_id is text.
            (201, 11, 1, "Start", "Courmayeur", 0.0, 0, 0),
            (202, 11, 1, "Valgris", "Valgrisenche", 50.0, 4000, -3000),
            (203, 11, 1, "Finish", "Courmayeur", 330.0, 24000, -24000),
        ],
    )
    db.executemany(
        "INSERT INTO results VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            ("ccc", 10, 1, 1, 1, "1", "GARCÍA", "José", "Male", "SE-M", "20:00:00"),
            ("ccc", 10, None, None, None, "2", "DUPONT", "Marie", "Female", "SE-F", "DNF"),
            ("ccc", 10, 2, 1, 1, "3", "ROSSI", "Anna", "Female", "V1-F", "101:30:00"),
            ("1", 11, 1, 1, 1, "7", "MÜLLER", "Jan", "Male", "V1-M", "80:00:00"),
        ],
    )
    db.executemany(
        "INSERT INTO timing_points (control_point_id, race_id, event_id, bib, time)"
        " VALUES (?, ?, ?, ?, ?)",
        [
            (101, "ccc", 10, "1", "00:00:00"),
            (102, "ccc", 10, "1", "06:00:00"),
            (103, "ccc", 10, "1", "20:00:00"),
            (101, "ccc", 10, "2", "00:00:00"),
            (102, "ccc", 10, "2", "-9:00:00"),  # "no passage" sentinel
            (101, "ccc", 10, "3", "00:00:00"),
            (102, "ccc", 10, "3", "30:00:00"),
            (103, "ccc", 10, "3", "101:30:00"),
            # Out of order: the Tor race is incoherent.
            (201, "1", 11, "7", "00:00:00"),
            (202, "1", 11, "7", "90:00:00"),
            (203, "1", 11, "7", "80:00:00"),
        ],
    )
    db.execute(
        "INSERT INTO users VALUES (2, 'vic', 'vic@example.com', ?, '2024-01-01 10:00:00', NULL)",
        (BcryptHasher().hash(LEGACY_PASSWORD),),
    )
    db.execute("INSERT INTO user_results VALUES (2, 10, 'ccc', '1', 1, '2024-02-01 08:00:00')")
    db.execute(
        "INSERT INTO models (user_id, status, is_active, algorithm, feature_schema_version,"
        " hyperparams, metrics, training_set, library_versions, artifact, artifact_sha256,"
        " artifact_format, created_at) VALUES (2, 'succeeded', 1, 'gbr', 1, ?, ?, ?, ?, ?, 'abc',"
        " 'skops', '2024-03-01 12:00:00')",
        (
            json.dumps({"learning_rate": 0.1}),
            json.dumps({"mae": 600}),
            json.dumps([[10, "ccc", "1"], [99, "gone", "5"]]),
            json.dumps({"sklearn": "1.5"}),
            b"model-bytes",
        ),
    )
    db.commit()
    db.close()
    return path
