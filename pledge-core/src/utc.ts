// SPEC §0: a time is YYYY-MM-DDTHH:MM:SSZ and names a real UTC second.

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Why `iso`, already in the YYYY-MM-DDTHH:MM:SSZ form, names no real UTC
 * second, or null when it names one. Each case is refused by name, never
 * rolled over: 02-30 is not 03-02 and T24:00:00 is not the next day.
 */
export function unrealTime(iso: string): string | null {
    const year = Number(iso.slice(0, 4));
    const month = Number(iso.slice(5, 7));
    const day = Number(iso.slice(8, 10));
    if (month < 1 || month > 12) return `month ${iso.slice(5, 7)} does not exist`;
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    const last = month === 2 && leap ? 29 : DAYS_IN_MONTH[month - 1]!;
    if (day < 1 || day > last) return `${iso.slice(0, 7)} has no day ${iso.slice(8, 10)}`;
    if (Number(iso.slice(11, 13)) > 23) return `hour ${iso.slice(11, 13)} does not exist`;
    if (Number(iso.slice(14, 16)) > 59) return `minute ${iso.slice(14, 16)} does not exist`;
    if (Number(iso.slice(17, 19)) > 59) {
        return `second ${iso.slice(17, 19)} is refused: this spec has no leap second`;
    }
    return null;
}
