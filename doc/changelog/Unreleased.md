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

Changes after 0.27.3 are recorded here until the next release.

## Breaking changes

None.

## New features

- Generate 3D object from selection can now answer with parametric parts that the solid kernel builds, as the 3D Modeling workspace does: sketches on the front, top or right plane or on any face, extrusions and revolutions that add, cut or intersect, placed bodies for boolean work, fillets, chamfers, shells, mirrors, patterns, metric screw threads and lofts. The skill sent to the model is now version 3 and asks for format version 2; it also explains when to use parts or plain shapes, how to link components with insertion points and how to keep the components of an exploded drawing apart. A step the kernel cannot build stays in the feature list of its part, switched off, and a part with nothing left stays as an empty piece (SC-0174).

## Improvements

None.

## Fixes

None.

## Security

None.

## Engineering

None.
