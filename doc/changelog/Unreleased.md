---
id: "REL-0003"
title: "Pending changes"
status: "proposed"
domain: "changelog"
owners: ["Yoshikemolo"]
applies_to: ["ximply-design-studio"]
related: ["FEAT-0028"]
source: ["Project change history and owner changelog requirements"]
version: "Unreleased"
date: null
summary: "Pending changes"
breaking_changes: false
capability_status: "local-preview"
---

# Unreleased — Pending changes

Changes after 0.23.0 are recorded here until the next release.

## Breaking changes

None.

## New features

- The picture of a 3D object on the page is drawn the way its main view is: rendered, material preview, solid, wireframe or outlines. Every look but the rendered one lets the page show through, and objects made before keep the rendered look.
- Parts can be made into spur gears in the solid kernel: a standard involute spur gear of 6 to 300 teeth, drawn from its number of teeth, module, pressure angle (14.5 to 30 degrees, 20 by default), bore and backlash and extruded by its face width; two gears of one module mesh at m (z1 + z2) / 2. The gear has no root fillet, as its flank runs straight to the root below the base circle, and undercut is not modelled. The modeling workspace offers gears once their interface is added.
- Parts can be given screw threads in the solid kernel: a 60 degree metric thread started from a picked rim, outside a cylinder as on a screw or inside a hole as in a nut, right or left hand, with a pitch, a length and the ISO metric depth unless another one is given. Stored parts and the API accept the new thread feature. The thread has a sharp V root, ends abruptly at its length, does not change the diameter of the cylinder or hole it is cut into, and takes a few seconds to build. The modeling workspace offers threads once their interface is added.

## Improvements

None.

## Fixes

None.

## Security

None.

## Engineering

None.
