# ADR-027 · The weather comes from Open-Meteo, which is told a rounded place only when the owner writes one, and several missed times are one event

- **Status:** Accepted with the owner's yes to the push that brings it to main; the owner is asked about the provider in that request.
- **Date:** 2026-12-22
- **Decided by:** an agent, for task E-3 (issue #279)

## Context
- E-3 wants a time that comes and a forecast that crosses a threshold as outside events (ADR-020). A forecast needs a place, and
  whoever gives it learns that place: something of the owner's leaves Fleet (`docs/vision.md`, «Own»).
- [Open-Meteo](https://open-meteo.com/en/docs) gives an hourly forecast for coordinates, without a key. [Its terms](https://open-meteo.com/en/terms):
  the free use is for non-commercial purposes, under 10,000 calls a day; its server logs may hold coordinates and are deleted after 90 days.
- A hub can be down for days, and a daily schedule then has several times nobody was told of.

## Decision
1. **Open-Meteo, only when configured.** The owner writes `weather` in `<hub data>/time-place.json`, and `source: "open-meteo"` in it by
   name, since it is who gets to know the place. Without that nothing is asked and nothing leaves the hub.
2. **It gets the least that works:** the place rounded to two decimals (about a kilometre), the measures and how many hours, about once
   an hour and when the hub starts or that part of the file changes. No key, no name, no redirect followed. Of its answer only numbers are taken.
3. **Several missed times of one schedule are one event,** the last one's, with how many came before it.

How it behaves in full is in `docs/spec.md`, «Time and weather».

## Alternatives rejected
- **A provider with a key:** an account and a secret to look after, and the place then belongs to a name.
- **A national weather service:** free, but each covers its own country, so the code would say where the owner lives.
- **A sensor or a home hub of the owner's:** sends nothing out, but measures now and forecasts nothing. It can be a webhook sender today.
- **The exact place:** no better forecast, since a model's cells are a kilometre wide or more.
- **One event for each missed time:** a week away would be seven things to read about one. **None:** AC-1 asks for the event after a restart.

## Consequences
- Open-Meteo sees the hub's network address with the place.
- **Used for a side business, the free service is outside its terms.** That needs its paid plan or another source, which is one more
  implementation of the port `Forecast` (`packages/hub/src/time-place/open-meteo.ts`).
- When it is down there is no weather, the source's `problem` says so, and nothing else stops.

**Wrong if:** a hub without `weather` in its file sends any request to Open-Meteo; one with it sends more of the place than two decimals;
or a schedule missed several times leaves more than one event at the next start.
