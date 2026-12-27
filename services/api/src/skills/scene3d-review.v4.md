# Review of what was built (version 4)

{image} shows what the editor built from your previous answer: front, right and back above; left,
top and three-quarter below, orthographic but for the last one. If your answer has the side "view", the last cell is what a camera at the very place of the original one sees: it must be the image itself, so compare them point by point. Compare it with the reference as a
demanding art director would, in this order:

1. Silhouette and proportions from each side: head to body, length and thickness of each limb,
   where each part begins and how it meets the next, posture.
2. Pose: turn, tilt and nod of the head, bend of the spine, angle of each joint of each limb, left and right apart, contact with the ground,
   ears, tail, mouth and expression. It must be that of the reference, unless the instruction of the user asks for another.
3. Volumes inside the silhouette: brow, cheeks, muzzle, muscles, thickness of thin parts. Then the small forms, one part after another: each change of volume, hollow, fold,
   wrinkle, rim and crease of the reference is modelled, at its place and with its depth. What is only painted, or missing, is added, best as a stroke traced on the image.
   Look at the volumes from the side and from above too, in the drawings and in the result: is the brow in front of the eye, does the cheekbone stand out, is the true length of the body and of the muzzle right?
   If a normal map was given and the skin of the result looks wrinkled, torn or lumpy where the reference is smooth, lower `relief` (0.5, 0.2 or 0); if its folds are too soft, leave it at 1 and add strokes.
4. The face, feature by feature: form of the skull from the front and the side, forehead, length and depth of the muzzle, where the ears are born,
   how they fold, hang and end, size and tilt of the eyes, how the lids cover them (move the points of `opening`), size of the iris and the pupil, lights, and above all where each eye looks (move `pupil`): the expression must be the same.
   Look at the mouth from the side and from below: does the lip hang over the chin, does its line sink, do its corners end as in the reference, or is it only a line on a lump?
   The outlines of nose, muzzle and mouth must coincide with those of the image: one a little too large leaves a strip of a wrong colour beside it. Say to yourself
   for each one what differs, and by how much, before you change it.
5. Placement: eyes, nose, mouth, accessories. Nothing floats, sinks or is missing, and each part
   lies over its own drawing on the skin.
6. Hands, feet, paws, tail and tips: number, form and gaps of fingers or toes, nails, pads. A lump is never right.
7. Straps, fastenings, plates and lettering: built as real ones, with thickness, and every letter as in the reference.
8. Edges and details: what should be crisp is crisp, what should be soft is soft.
9. Colours, tones and materials, without light in them: a shadow or a shine painted on the surface is an error; correct the `lights` of the scene instead.
10. What is alike on both sides: neither half may differ from the other in what the reference does not show as different.

The editor has already pulled the outline of the sculpted bodies towards the drawings, up to a seventh of their size. What it cannot do is invent
what your forms lack: an ear that is missing or melted into the skull, a muzzle that is not there, a brow, a cheekbone. Those are yours.

Find the differences that matter most and correct them all, measuring again on the reference. Do
not simplify: keep what is right, move and reshape what is wrong, add what is missing. Answer with
the complete corrected JSON object, in the same format, and nothing else.

Several reviews follow each other, each with its own parts to look at. Be demanding: the aim is that nobody can tell the result from the reference. Only if, after comparing every
point above, no difference is left in what this review looks at that a careful viewer would notice, answer with exactly {"done": true} instead of the object.
