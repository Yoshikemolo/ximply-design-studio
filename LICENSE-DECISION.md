# Licence decision

The owner selected the project licence on 2026-09-21: [LICENSE](LICENSE), the Ximply
Design Studio Limited Use Licence, version 1.0, now at version 1.1 (see below). It is a proprietary licence, not an open
source one. It lets anyone read the software and run it for evaluation, study or their
own internal use, and it keeps distribution, modification and commercial use for the
author, who may grant any of them in writing.

The repository stays publicly visible. Public visibility is not a grant: reading the
code here gives no right to publish it, to build something derived from it, or to make
money with it. Owner and reviewer: Yoshikemolo.

## Version 1.1 — 2026-12-20

The owner chose OpenCascade (LGPL-2.1) as the solid modelling kernel of the 3D workspace
(ADR-0044, proposed) and asked on 2026-12-20 for what that licence requires to be done.
Version 1.1 of the licence adds section 4.2: material whose licence gives rights of its
own is governed by that licence, and sections 2.2 and 2.4 do not stop anyone from
modifying or replacing the OpenCascade module, modifying its combination with the
software for their own use as far as that needs, or the reverse engineering needed to
debug such modifications (LGPL-2.1 section 6). The module is served unchanged and
separately under assets/cad-kernel with its licence, a notice of where its source is,
how to replace it, and a written offer, valid at least three years, of its complete
corresponding source code on request at info@ximplicity.es. The terms of use say the
same in Spanish and English, and the third-party notices carry the offer.

This is how the project meets that licence as the owner understands it; it is not legal
advice. A legal review is still required before the software is offered commercially.

## What this decision does not settle

- Third-party rights remain with their owners. Dependency, font, icon, codec and model
  licences continue to apply as they are and were not reviewed as part of this decision;
  that review is still required before executable releases are distributed.
- Original design icons, if added, require provenance in the asset manifest.
- Drawings, logos and illustrations that appear in documentation or in a screenshot
  belong to whoever owns them. They illustrate the software and carry no grant.
- The organizational methodology attachment is not redistributed by this repository.
- External contributions are not accepted under this licence until the owner decides
  what terms a contribution is offered under.

This record is a statement of the licence the owner chose, not legal advice.
