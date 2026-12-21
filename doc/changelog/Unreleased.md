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

Changes after 0.27.2 are recorded here until the next release.

## Breaking changes

None.

## New features

None.

## Improvements

None.

## Fixes

- Generate 3D object no longer fails with "The 3D object the model answered with does not follow the format" when the model writes points one by one, such as a lathe profile as `[[0.1, 0], [0.12, 0.3]]`: such lists are read as the flat list they stand for, in the API and in the editor, and a point with the wrong count of numbers is still refused. The skill sent to the model is now version 2 and says that every list of points is one flat list of numbers (SC-0174).

## Security

None.

## Engineering

None.
