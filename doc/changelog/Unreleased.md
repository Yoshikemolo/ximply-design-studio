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

Changes after 0.21.1 are recorded here until the next release.

## Breaking changes

None.

## New features

- A 3D Modeling workspace, chosen in the header: add shapes, lights and cameras, link pieces to one another with their insertion points, move, rotate and scale them with handles or by number, give them materials with texture maps, and see the scene as wireframe, solid, material preview or rendered. Each change is one step of History.
- A 3D object lives on the page as a layer that shows its last render, so pictures, PDF, SVG, groups and History work with it as with any picture. Double-click it, or use Edit in 3D, to open it in the 3D workspace.
- Drawings of the page start 3D pieces: give depth to closed shapes with their holes, turn a profile about an axis, or run a tube along a path. Artwork of the page can also become a texture.
- Import GLB, glTF, OBJ, STL, PLY, FBX, 3MF, Collada and USDZ files; export GLB, glTF, STL, OBJ in a ZIP, PLY and USDZ. File offers Import a 3D file and Export in 3D too.
- On the page, a chosen 3D object has a navigation gizmo beside its top right corner: drag it to turn the point of view, click an axis to look along it, or use the arrow keys. The object is painted live while it turns, and the turn is one step of History.
- Lights show in the 3D view as round badges that face the eye and keep their size on the screen; the direction of a sun, the cone of a spotlight and the frame of an area light stay as 3D outlines. Framing takes in lights and cameras too. The badges keep the same size in pixels in every view, divided or not, with or without perspective.
- The 3D workspace divides the screen into one, two or four views (top, front, right and perspective, as in Blender). A camera and a thick blue frame mark the main view, which the page shows; in Drawing, the properties of a 3D object choose which view or camera of the scene the page shows.
- The 3D tools group of Drawing offers Generate 3D object from selection while a provider of AI Tools has a token, and the Result choice of AI Tools adds 3D beside Bitmap and Vector, which sends the prompt with the selection.
- A sphere has a Type in its properties: UV sphere (quadrilaterals and poles), ico sphere (equal triangles) or quad sphere (quadrilaterals without poles), keeping its radius. Wireframe hides the diagonal of each flat four-sided face, an option in Edit > Settings > 3D and in the Views menu.
- A Model group in the 3D workspace combines pieces with OpenCascade: union, subtract and intersect keep the first piece chosen and use up the others, and round or bevel edges of a piece: the tool opens in the panel, edges are chosen with presses in the view and drawn thick in blue, and with none chosen every edge changes. Parts show their real edges in dark lines in the solid and material views. The piece becomes a parametric part whose list of features, in its properties, changes sizes, leaves steps out or deletes them, and marks in red a step the kernel could not build while the rest stays. Each change is one step of History; the part keeps its last mesh, so it draws, renders and exports without the kernel.
- Hollow out a part leaving the faces pressed open, mirror it about a plane of the piece or of a face, and repeat it in a row or around an axis. Any step of the list of features opens again in its panel to be changed in its place, sketch included. A step the kernel cannot build is said in the view at once.
- Edges are chosen as in a CAD program: the visible edge nearest to the pointer within a few pixels lights up before it is pressed, and an edge behind a face cannot be taken.
- Sketches have icon tools in their panel (rectangle, circle, polygon, move a shape) and snap within a few pixels to corners and ends, middles, crossings, centres of circles and of the face, and circles tangent to sides, each kind switched with its icon and shown by a mark in the view. Extruding shows a see-through preview and an arrow whose handle drags the depth, kept in step with the field; the operations are icons too.
- Sketch on a face, as in a CAD program: press a face of a piece and the view looks straight at it; drag rectangles, circles and polygons on its plane, a shape inside another making a hole; then extrude the sketch to add, cut (to a depth or through all, one way or both), intersect or make a new solid, or revolve it about an axis of the sketch. Circles stay true circles in the solid.
- The handles of the 3D workspace take the keys of the page: Alt while dragging leaves the originals and moves, turns or scales copies; Shift keeps a move on a plane to one axis or the exact diagonal, keeps a free move to its main axis, scales the axes of a plane or of the centre alike, and turns in steps of 45°.
- The chosen pieces are outlined in the accent colour along their silhouette only, with a fainter line where they are hidden.
- The head of every view holds, at one height: its name, which opens quick views (front, back, sides, top, bottom, perspective, cameras) and takes the name of what it shows; its shading buttons; and a camera, filled and blue on the view the page shows and grey lines on the others. The name of the view in use is blue. The bar of the workspace no longer repeats these.
- Pieces are renamed as layers are: double press, F2 or the context press opens the name, Enter or leaving keeps it and Escape does not.
- Every view has its own shading buttons beside its name (wireframe, solid, material preview, rendered as on the page), kept with the object; the bar of the workspace no longer repeats them.
- The list of pieces hangs from the scene: choosing the scene shows its light and background, and choosing pieces shows their properties with their material below.
- In a divided screen every view turns as much for the same move of the mouse, and the wheel keeps bringing views without perspective closer instead of jumping back.
- Each view of the 3D workspace has the navigation gizmo fixed in its top right corner.
- A double press on a 3D object of the page that is not locked opens it in the 3D workspace, with the selection or direct selection tool, chosen or not.
- Edit > Settings > 3D sets the unit of length, the detail of the picture on the page, the floor grid, steps when moving, and shows which graphics card draws.
- Engineering groundwork for modelling parts: a solid kernel, OpenCascade through replicad, builds the features of a part in a worker (extrude and revolve to add, cut or intersect, with draft, back and symmetric depth; rounds and chamfers on all edges, the edges a feature made or picked ones; shells; bodies placed by a matrix, closed meshes as solids; mirror; linear and circular patterns) and writes STEP in millimetres. A failing feature is reported and left out while the rest go on. The workspace does not offer these tools yet. OpenCascade (LGPL-2.1) is a separate module under /assets/cad-kernel, downloaded only when a part is built, with its licence and how to replace it (ADR-0044, proposed). Its loader needs `'wasm-unsafe-eval'` and `'unsafe-eval'` in the policy of the worker; the host configuration is not changed yet, so on hosts whose policy reaches the worker, building a part fails until it is.
- The API checks parametric parts, the edge lines of meshes, the divided layout of the 3D workspace with the shading of each view, and ico spheres as strictly as the editor.
- Generate 3D object from selection: the selected illustration goes, as one picture, to the provider connected in AI Tools, together with instructions on how to build a 3D object, and what the model answers becomes a new group of 3D pieces with their materials, links and insertion points, as one step of History. Textures are cut from the selected picture itself. The command is offered only while a provider token is saved (SC-0174). Its place in the 3D tools of the rail is added separately.

## Improvements

None.

## Fixes

None.

## Security

- The 3D object a model answers with is untrusted data: the API service and the editor both check it against a closed format with bounded numbers, totals and links; nothing in it is run or fetched, its names are plain text, and only one picture of the selection and the user's words are sent, on the user's action (SEC-0012, SC-0174).
- The worker of the solid kernel gets a policy of its own, which lets it run WebAssembly and allows scripts and requests only from the same origin; the page keeps its policy (ADR-0044, accepted by the owner).
- The solid modelling module (Open CASCADE Technology, LGPL-2.1) is served unchanged and apart with its licence, where its source is, how to replace it and a written offer of its complete source code for at least three years. The licence of the project moves to version 1.1, whose section 4.2 keeps the rights that licence gives, and the terms of use say the same in Spanish and English.

## Engineering

- New route `POST /api/ai/generate-3d` with the same session, licence, token, provider and rate checks as `/api/ai/generate`, and a versioned skill file, `services/api/src/skills/scene3d-from-drawing.v1.md`, that the model receives. The streamed answer of both routes now shares one implementation, in the API and in the session service of the editor.
