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

Changes after 0.26.0 are recorded here until the next release.

## Breaking changes

None.

## New features

- A panorama picture as the light around a scene: chosen in the properties of the scene, stored with it, and reflected by the pieces in rendered views and on the page. The format and the API check it (SC-0183).
- Lines in sketches: corners placed one press at a time, snapped like the other shapes, with a segment that follows the pointer; pressing the first corner, Enter or Close the shape closes the line into a shape, Shift keeps segments to multiples of 45 degrees as in Illustrator, and Escape leaves an open line out (SC-0182).

## Improvements

- Edges are smoothed again when effects of the rendered look are on, as the passes draw without the smoothing of the screen (SC-0183).

## Fixes

None.

## Security

None.

## Engineering

None.
