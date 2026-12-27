---
description: find the cause of a defect on a printed part and correct it, such as stringing, warping, poor first layer, visible layers, sagging, splitting, gaps or shifted layers.
---
# Fix print defects

## Steps

1. Identify the defect. You cannot see the printed part: ask for a description, where it appears, the material, and whether it started suddenly. One or two questions, not a form.
2. A defect that appears suddenly with settings that used to work usually comes from the printer or the filament. Say so before touching any setting.
3. `get_state` and `get_config`: compare with the Prusa preset. Going back to that preset is often the best first test.
4. Start with what costs nothing (clean the sheet, dry or change the spool). Then change one setting at a time, by a small step.
5. After the change, say what to print to check it: a small test part rather than the whole print.

`temperature`, the fan options and `extrusion_multiplier` belong to the filament preset, `retract_length` to the printer preset. Use `search_options` when in doubt.

## Causes and corrections

**Stringing**: temperature too high, wrong retraction, or damp filament.
- Try a dry spool and clean the nozzle.
- Lower `temperature` by 5 to 10 °C.
- Check `retract_length`: 2 mm at most on MK2.5 and MK3, about 3.2 mm on the MINI. For any other printer, keep the value of the preset.
- Leave `wipe` on. `avoid_crossing_perimeters` helps too.

**Warping, corners that lift**: the part cools unevenly. Common with ASA, ABS and PC.
- Clean the sheet with 90 % isopropyl alcohol. No draughts. Enclosure for ASA and ABS.
- Add a brim (`brim_width`), and `draft_shield` without an enclosure.
- PLA and PETG: check that the fan really works. ASA and ABS: too much fan makes it worse.

**First layer that does not stick**: clean the sheet, then redo the first layer calibration on the printer (Live Adjust Z). Do not squash the layer to make up for a dirty sheet. No slicer setting replaces this.

**First layer wider than the rest**: raise `elefant_foot_compensation`, about 0.2 mm for a 0.4 mm nozzle.

**Visible layers**: lower `layer_height`, or use a variable layer height on the curved areas. Below 0.10 mm the gain is small. A smooth slope always shows some steps.

**Sagging bridges and overhangs**: turn the part first. Otherwise raise `bridge_fan_speed` if the material allows it, lower `bridge_speed`, lower `bridge_flow_ratio` a little, or add a support in the middle of a long bridge.

**Rough surface above supports**: turn the part if possible. Raise `support_material_interface_layers` to 3 or 4, or reduce `support_material_contact_distance` a little: better surface, but the support is harder to remove.

**Supports that break**: reduce `support_material_spacing` (grid and snug styles), lower `support_material_speed`, or add a brim.

**Layers that split**: too cold or too much cooling. Raise `temperature` by steps of 5 °C, and reduce the fan for ASA and ABS. Stay within the range given by the maker of the filament.

**Gaps, missing material**: partly blocked nozzle, dirty extruder gears, nozzle too close to the bed, or wrong filament preset. Check these before `extrusion_multiplier`, which would only hide the cause.

**Waves after sharp edges (ghosting)**: vibrations. Check the belts and put the printer on a firm surface, then lower `external_perimeter_speed`.

**Shifted layers**: usually a mechanical problem: belt tension, loose pulley, something in the way. Use normal mode rather than stealth mode for large prints. No slicer setting repairs this.

For repairs on the printer, send the user to the guide for their model on help.prusa3d.com. Do not make up a procedure.

Sources: help.prusa3d.com/article/stringing-and-oozing_1805, warping_2011, first-layer-issues_1804, elephant-foot-compensation_114487, poor-bridging_1802, bad-looking-surface-above-supports_1803, failing-supports_1807, layer-separation-and-splitting-fdm_1806, under-extrusion_2007, ghosting_1801, layer-shifting_2020
