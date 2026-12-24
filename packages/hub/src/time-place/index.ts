// The time and the weather as outside events (E-3): two sources behind the event door (ADR-020), `clock` for the owner's
// schedules and `weather` for a forecast that crosses a threshold of theirs. Both are set up by one file the owner writes.
// `shown` is what a clock in a zone shows, from which reminders/ takes the owner's day.
export { TimePlaceFile, TIME_PLACE_FILE } from './file.ts';
export { ClockSource } from './clock.ts';
export { WeatherSource } from './weather.ts';
export { openMeteo } from './open-meteo.ts';
export { shown } from './when.ts';
