---
description: compare two or more settings by slicing each one, and give the time, the filament and the effect on strength and look.
---
# Compare settings

Time and filament are measured by slicing. Never estimate them.

## Steps

1. Agree on what is compared, in two to four variants. Change one thing at a time, otherwise nobody can tell which change made the difference.
2. `get_state`: note the presets and the bed. `get_config`: note the present value of each option you will change. You need them to put everything back.
3. `slice` the present settings: this is the reference.
4. For each variant: `set_config`, then `slice`. Keep `estimated_print_time_seconds`, `filament_used_g`, `filament_cost` and the warnings. If a variant cannot be sliced, say why and go on.
5. Put the noted values back with `set_config`, and check them with `get_config`. Do this even if the comparison stops halfway. Then let the user pick a variant, and apply only that one.

Tell the user before you start that the settings will change during the comparison and come back at the end. If they refuse a change, stop there and put the values back.

To see where the time goes, `get_gcode_layers` with `include_roles` gives the time of each kind of extrusion.

## Judge the rest

Strength and look are not measured: say that these are general rules.
- More `perimeters`: stronger. More `fill_density`: mostly more resistance to compression, more weight, more time. More than 30 % is rarely useful.
- Lower `layer_height`: finer slopes and curves, much more time. It does not sharpen details seen from above.
- Too little infill can make flat tops sag. More `top_solid_layers` corrects this.
- `filament_cost` is only right if the price is set in the filament preset. If it is 0, leave the cost out.

## Answer

A short table: variant, time, filament, difference from the present settings, strength, look. Write times in hours and minutes. Then one recommendation with its reason, and which settings are active now.

Sources: help.prusa3d.com/article/layers-and-perimeters_1748, infill_42
