# Sound effects

Every source is CC0 1.0 (public domain, <https://creativecommons.org/publicdomain/zero/1.0/>): no credit is needed, this
file is here so that a sound can be traced and replaced. `scripts/demo-video/make-sfx.sh` cuts these files from the
originals. None is AI-generated: each was recorded or made by the person or studio named, on the date given.

The Kenney packs are zips of OGG files. Freesound asks for an account to download an original, so those sounds are cut
from the page's own HQ OGG preview (`https://cdn.freesound.org/previews/…`), the file name given here in brackets.

## The sounds

| id            | source                        | author              | original file                                                                                     | why it is not AI-generated                                                          |
| ------------- | ----------------------------- | ------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `whoosh`      | [Freesound 427823][whoosh]    | Kinoton             | `427823__kinoton__whoosh-1.wav` (`427823_2247456-hq.ogg`)                                         | Kinoton recorded a swung bamboo stick (MixPre-6, Mk 012), uploaded 2018-05-09       |
| `slide-stone` | [Freesound 321488][stone]     | dslrguide           | `321488__dslrguide__scraping-stone.wav` (`321488_5485024-hq.ogg`)                                 | dslrguide recorded an axe dragged over a stone slab (Zoom H5), uploaded 2015-09-07  |
| `slide-metal` | [Freesound 448414][bolt]      | LordForklift        | `448414__lordforklift__bolt-lock-7.ogg` (`448414_2294740-hq.ogg`)                                 | LordForklift recorded a deadbolt, uploaded 2018-11-19                               |
| `click`       | [Kenney: UI Audio][ui]        | Kenney (Kenney.nl)  | `mouseclick1.ogg`                                                                                 | Kenney Vleugels's pack of 2012                                                      |
| `tick`        | [Kenney: Interface Sounds][i] | Kenney (studio)     | `tick_004.ogg`                                                                                    | Kenney's pack of 2020-02-11                                                         |
| `pop`         | [Kenney: Interface Sounds][i] | Kenney (studio)     | `drop_002.ogg`                                                                                    | Kenney's pack of 2020-02-11                                                         |
| `slam`        | [Kenney: Sci-Fi Sounds][sci]  | Kenney (studio)     | `impactMetal_004.ogg`                                                                             | Kenney's pack of 2020-10-11                                                         |
| `hit`         | [Kenney: Sci-Fi Sounds][sci]  | Kenney (studio)     | `lowFrequency_explosion_001.ogg`                                                                  | Kenney's pack of 2020-10-11                                                         |
| `rise`        | [Freesound 388448][rise]      | deLargeBC           | `388448__delargebc__reverse-cymbal.wav` (`388448_7301591-hq.ogg`)                                 | deLargeBC sampled an Arturia DrumBrute analogue drum machine, uploaded 2017-04-19   |
| `success`     | [Kenney: Interface Sounds][i] | Kenney (studio)     | `confirmation_003.ogg`                                                                            | Kenney's pack of 2020-02-11                                                         |
| `error`       | [Kenney: Interface Sounds][i] | Kenney (studio)     | `error_008.ogg`                                                                                   | Kenney's pack of 2020-02-11                                                         |
| `notify`      | [Freesound 380482][notify]    | Jofae               | `380482__jofae__chime-notification.wav` (`380482_6512973-hq.ogg`)                                 | Uploaded by Jofae on 2017-02-10, before AI sound generators                         |
| `type`        | [Freesound 421583][type]      | UberBosser          | `421583__uberbosser__qkey.wav` (`421583_8368754-hq.ogg`)                                          | UberBosser recorded a mechanical keyboard's Q key with a phone, uploaded 2018-03-11 |
| `switch`      | [Freesound 210306][switch]    | Soundscape_Leuphana | `210306__soundscape_leuphana__20131209_light-switch_olympusls10_xy.wav` (`210306_3844637-hq.ogg`) | Students at Leuphana University recorded a light switch (Olympus LS10), 2013-12-09  |

`rise` is played at 84 % of its speed, which makes the 1.26 s reverse cymbal 1.5 s long.

## The alternates

In `alternates/`, not used by `sfx.json`. To use one, point the id's `file` in `sfx.json` at it.

| id            | source                        | author          | original file                                                              | why it is not AI-generated                                          |
| ------------- | ----------------------------- | --------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `slide-stone` | [Freesound 667284][alt-stone] | alegemaate      | `667284__alegemaate__stone-scrape.wav` (`667284_2531187-hq.ogg`)           | alegemaate recorded a stone wall being scraped, uploaded 2022-12-29 |
| `slide-metal` | [Freesound 448395][alt-bolt]  | LordForklift    | `448395__lordforklift__metallic-bolt-lock-2.ogg` (`448395_2294740-hq.ogg`) | LordForklift recorded a metal bolt being moved, uploaded 2018-11-19 |
| `slam`        | [Kenney: Impact Sounds][imp]  | Kenney (studio) | `impactPunch_heavy_002.ogg`                                                | Kenney's pack of 2019-12-19                                         |
| `hit`         | [Kenney: Sci-Fi Sounds][sci]  | Kenney (studio) | `lowFrequency_explosion_000.ogg`                                           | Kenney's pack of 2020-10-11                                         |

## How the two candidates compared

Measured on the cut files. "Sounds for" is the time until it stays 40 dB under its peak.

| id            | candidate                               | sounds for | energy under 80 Hz | energy after 250 ms |
| ------------- | --------------------------------------- | ---------- | ------------------ | ------------------- |
| `slide-stone` | **321488** (chosen)                     | 380 ms     | 2 %                | 42 %                |
|               | 667284                                  | 380 ms     | 22 %               | 28 %                |
| `slide-metal` | **448414** (chosen)                     | 290 ms     | 0 %                | 1 %                 |
|               | 448395                                  | 370 ms     | 0 %                | 2 %                 |
| `slam`        | **impactMetal_004** (chosen)            | 160 ms     | 6 %                | 0 %                 |
|               | impactPunch_heavy_002                   | 230 ms     | 5 %                | 0 %                 |
| `hit`         | **lowFrequency_explosion_001** (chosen) | 575 ms     | 31 %               | 6 %                 |
|               | lowFrequency_explosion_000              | 895 ms     | 35 %               | 33 %                |

The stone slide is the one that isn't better in every column: it is a drag to the end of its 0.38 s, so it has more
energy late, but a tenth of the rumble.

[whoosh]: https://freesound.org/people/Kinoton/sounds/427823/
[stone]: https://freesound.org/people/dslrguide/sounds/321488/
[bolt]: https://freesound.org/people/LordForklift/sounds/448414/
[rise]: https://freesound.org/people/deLargeBC/sounds/388448/
[notify]: https://freesound.org/people/Jofae/sounds/380482/
[type]: https://freesound.org/people/UberBosser/sounds/421583/
[switch]: https://freesound.org/people/Soundscape_Leuphana/sounds/210306/
[alt-stone]: https://freesound.org/people/alegemaate/sounds/667284/
[alt-bolt]: https://freesound.org/people/LordForklift/sounds/448395/
[ui]: https://kenney.nl/assets/ui-audio
[i]: https://kenney.nl/assets/interface-sounds
[imp]: https://kenney.nl/assets/impact-sounds
[sci]: https://kenney.nl/assets/sci-fi-sounds
