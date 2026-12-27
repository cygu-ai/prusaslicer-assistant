---
description: choose the material, the presets and the settings that suit the use of the part (decoration, strength, outdoors, heat, flexibility, speed).
---
# Choose settings by material and use

## Steps

1. Find out the use: look, strength, heat, outdoors, flexibility, speed. Ask one question if it is not clear, and which material is available.
2. `get_state`, then `list_presets`. Start from the Prusa preset for this printer, nozzle and material: its temperatures, speeds and cooling are already tuned. The values below help to choose a material. They do not replace the preset.
3. Propose the few options that really matter for this use, with the reason. Three changes are usually enough.
4. Once the user agrees: `select_preset`, then `set_config`. For one object among several, use `set_object_config`.
5. `slice`, then give the time, the filament and the warnings.

## Material

| Material | Good for | Limits | Usual nozzle / bed |
|---|---|---|---|
| PLA | models, prototypes, fine detail, large flat parts | brittle, softens above 60 °C, degrades in sunlight | 210-215 / 60 °C |
| PETG | mechanical parts, holders, most outdoor uses below 80 °C | strings, poor bridges and overhangs, supports hard to remove, bonds strongly to smooth sheets | 230-240 / 85-90 °C |
| ASA | outdoors, sunlight, heat up to about 93 °C | warps, large parts need an enclosure, fumes: ventilate without a draught | 260 / 105-110 °C |
| Flexible (TPU) | seals, washers, tyres, wear | slow, strings, very bad overhangs, for experienced users | 230-245 / 60-75 °C |

- PLA and PETG need a lot of cooling: a closed enclosure does not help them.
- Do not recommend any printed part for contact with food: germs grow in the grooves between layers.
- For a part whose failure could hurt someone, say that you cannot guarantee its strength.

## Settings by use

- **Strength**: `perimeters` first (3 or more), because walls give most of the strength. `fill_density` mainly helps against compression, and more than 30 % is rarely useful. Orientation counts as much: layers split more easily than they break across.
- **Look**: `layer_height` 0.15 or 0.10 mm. Below 0.10 mm the gain is small and the time is long. `seam_position` moves the seam. `ironing` smooths flat tops.
- **Speed**: a higher `layer_height` first, up to 80 % of the nozzle diameter, then less `fill_density`. Most models print well with 10 to 15 %. A larger nozzle gains more if the user has one.
- **Parts that fit together**: at least 0.3 mm of play for moving parts. Check `elefant_foot_compensation`: about 0.2 mm for a 0.4 mm nozzle, already on in the Prusa presets.
- **Fine text or details seen from above**: the layer height changes nothing there. A smaller nozzle does.

Sources: help.prusa3d.com/article/pla_2062, petg_2059, asa_1809, flexible-materials_2057, layers-and-perimeters_1748, infill_42, elephant-foot-compensation_114487
