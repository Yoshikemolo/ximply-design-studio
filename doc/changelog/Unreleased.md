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

Changes after 0.28.1 are recorded here until the next release.

## Breaking changes

None.

## New features

None.

## Improvements

None.

## Fixes

- Generate 3D object from selection now waits up to 20 minutes for the model, instead of the 10 minutes of other requests, so a reasoning model that thinks over a large object with parts is no longer cut off with "did not answer in time or is unreachable". The server can set this wait from 30 to 3600 seconds with `XDS_MODEL_3D_TIMEOUT_SECONDS`; other requests keep `XDS_MODEL_TIMEOUT_SECONDS` (SC-0174).

## Security

None.

## Engineering

None.
