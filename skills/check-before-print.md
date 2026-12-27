---
description: check that the bed is ready to print, looking at supports, bed adhesion, thin walls and slicing warnings. Read it when the user asks whether a print will work.
---
# Check before printing

Look first, report, and change nothing until the user has chosen. This guide is for filament printers.

## Steps

1. `get_state`: printer, print and filament presets, bed status, open dialog. Ask which material is really loaded if there is any doubt: you cannot see it.
2. `get_objects`: number of objects, size, height, settings of their own, painted supports.
3. `get_config` for the options below.
4. `slice`: read every entry of `warnings`. PrusaSlicer reports stability problems there. Quote them in plain words and take them more seriously than your own reading of a picture.
5. `switch_view`, `set_camera` then `capture_view`, from the front and from low down, to see overhangs, thin parts and parts that do not touch the bed. This moves the user's view: tell them.

## What to look at

**Supports** (`support_material`, `support_material_auto`, `support_material_buildplate_only`, `support_material_style`, `support_material_threshold`)
- Anything that starts in mid-air needs a support, or another orientation. Short horizontal bridges print without.
- Overhangs of about 45 to 60 degrees print cleanly. With a Nextruder and 360-degree cooling (MK4S, CORE One, CORE One+, CORE One L), up to 75 degrees.
- `support_material_threshold` counts the other way: from the horizontal, 90 being a vertical wall. 0 means automatic and is the recommended value.
- Suggest turning or cutting the model before adding supports: the surface above a support is never as good.

**Adhesion** (`brim_type`, `brim_width`, `skirts`, `draft_shield`)
- Suggest a brim for a tall object on a small base, for several small objects, and for materials that warp (ASA, ABS, PC). At least 3 mm wide.
- `brim_width` at 0 means no brim, whatever `brim_type` says.
- ASA and ABS: ask whether the printer is enclosed. If not, suggest `draft_shield`.
- PETG, ASA, ABS and flexible materials can bond too strongly to a smooth sheet: mention a glue stick or a textured or satin sheet.

**Thin walls and small details** (`nozzle_diameter`, `perimeters`, `thin_walls`, `perimeter_generator`)
- A wall thinner than one extrusion is not printed: about 0.45 mm with a 0.4 mm nozzle. Two perimeters need about 0.9 mm.
- No tool measures the thickness of a wall. Look at the sliced preview, and say that this is a visual check.

**Layers** (`layer_height`, `first_layer_height`)
- The layer height stays below 80 % of the nozzle diameter: 0.32 mm for a 0.4 mm nozzle.

## Answer

Give a verdict first: ready, ready with a reservation, or not ready. Then the problems, most serious first, each with the change you suggest. End with the time and the filament from `slice`. Say what you could not check: loaded material, clean sheet, first layer calibration.

Sources: help.prusa3d.com/article/modeling-with-3d-printing-in-mind_164135, support-material_1698, skirt-and-brim_133969, first-layer-issues_1804, layers-and-perimeters_1748
