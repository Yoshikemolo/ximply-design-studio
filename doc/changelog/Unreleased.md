---
id: "REL-0003"
title: "Pending changes"
status: "proposed"
domain: "changelog"
owners: ["Yoshikemolo"]
applies_to: ["ximply-design-studio"]
related: ["FEAT-0028", "FEAT-0013", "FEAT-0014", "FEAT-0022", "ADR-0043", "SEC-0015"]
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
- Gear in the Model group: a spur gear with involute teeth from its number of teeth, module, pressure angle, thickness and bore, lying on the floor as a new part; gears of the same module mesh.
- Thread in the Model group: press the round rim where it starts, outside a cylinder for a screw or inside a hole for a nut, and give its pitch, length and hand; a 60 degree metric thread is cut into the part as a step of its list.
- Export in 3D offers STEP when the scene has a part: the chosen part, exact, in millimetres, for CAD programs.

## Improvements

- How to use, in Help, has a 3D Modeling section in English and Spanish: opening a 3D object, views and shading, pieces, modelling tools, sketches, gears and threads, files, and generating from a drawing.

## Fixes

None.

## Security

None.

## Engineering

- The 3D workspace is documented: a proposed record of the native format of 3D objects (ADR-0043, awaiting the owner's review), a security record for untrusted 3D files, scenes and model output (SEC-0015), the scenarios the code already cited (SC-0171 to SC-0173 and SC-0175 to SC-0178) with their evidence and limits, and the implemented scope and remaining gates of FEAT-0013, FEAT-0014 and FEAT-0022.
