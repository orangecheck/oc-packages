"""SPEC §0: a time is YYYY-MM-DDTHH:MM:SSZ and names a real UTC second."""

from __future__ import annotations

from typing import Optional

_DAYS_IN_MONTH = (31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)


def unreal_time(iso: str) -> Optional[str]:
    """Why ``iso``, already in the YYYY-MM-DDTHH:MM:SSZ form, names no real UTC
    second, or None when it names one. Each case is refused by name, never
    rolled over: 02-30 is not 03-02 and T24:00:00 is not the next day. Same
    reasons as pledge-core's unrealTime."""
    year, month, day = int(iso[0:4]), int(iso[5:7]), int(iso[8:10])
    if month < 1 or month > 12:
        return f"month {iso[5:7]} does not exist"
    leap = (year % 4 == 0 and year % 100 != 0) or year % 400 == 0
    last = 29 if month == 2 and leap else _DAYS_IN_MONTH[month - 1]
    if day < 1 or day > last:
        return f"{iso[0:7]} has no day {iso[8:10]}"
    if int(iso[11:13]) > 23:
        return f"hour {iso[11:13]} does not exist"
    if int(iso[14:16]) > 59:
        return f"minute {iso[14:16]} does not exist"
    if int(iso[17:19]) > 59:
        return f"second {iso[17:19]} is refused: this spec has no leap second"
    return None
