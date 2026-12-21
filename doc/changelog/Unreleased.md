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

Changes after 0.25.0 are recorded here until the next release.

## Breaking changes

None.

## New features

- STEP files (`.step`, `.stp`) can be imported into a 3D object: the solid kernel reads them in metres, whatever unit they were written in, and their solids become one piece with the edges of the file, added as one undo step (SC-0180). The piece is a mesh; the history and structure of the file are not kept.

## Improvements

None.

## Fixes

None.

## Security

None.

## Engineering

None.
