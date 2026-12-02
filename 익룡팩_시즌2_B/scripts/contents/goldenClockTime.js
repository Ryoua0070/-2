// UTC epoch time makes this independent of the host's local timezone.
const PROPERTY = "pa:clock_kst_seconds";
export function syncGoldenClockTime(entity) {
    const seconds = (Math.floor(Date.now() / 1000) + 9 * 3600) % 43200;
    if (entity.getProperty(PROPERTY) !== seconds) entity.setProperty(PROPERTY, seconds);
}
