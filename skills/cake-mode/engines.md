# cake-mode in other engines

The effect has three parts:
1. Cut a mesh with a plane through the hit point, and cap the holes.
2. Draw the caps with a cake cross-section shader.
3. Add game feel: crumbs, a hit-stop and slow-mo, and a squishy sound.

Keep the rule: nothing changes until something is hit.

## Unity

- **Cutting.** Use [EzySlice](https://github.com/DavidArayan/ezy-slice) (MIT): `GameObject.Slice(planePos, planeNormal, crossSectionMaterial)` returns the upper and lower hulls with caps. Make the plane from the hit point and `Vector3.Cross(swingDirection, bladeDirection)`. Hide the original, give the cut-off hull a `Rigidbody` with a small push (about 0.2 m/s along the normal), and leave the other half where it was. Rate-limit to 4 slices a second.
- **Cross-section shader** (Shader Graph, on the cap material). Work in object space:
  - layer index `floor((posOS.y - minY) / unit)`, with `unit` = object height / 6.5;
  - a repeating band pattern: sponge 1.0, cream 0.18, sponge 1.0, jam 0.28;
  - pores from the built-in Voronoi node (cell density about 12 per unit, darken where distance < 0.25);
  - the frosting rim. EzySlice's cap UVs run 0–1 across the cut, so frosting where `min(uv, 1-uv) < 0.045` works for roughly round cuts.
  - Use roughness 0.85 for sponge, 0.25 for jam and 0.4 for frosting.
- **Crumbs.** A `ParticleSystem` with a mesh renderer (small squashed icosahedra), collision with the world, bounce 0.3, max 300 particles, coloured from the flavour.
- **Hit-stop.** `Time.timeScale = 0` for 0.08 s (unscaled), then 0.3 for 0.25 s.
- **Flavours.** A `ScriptableObject` mapping tags or layers to colour sets.

## Unreal

- **Cutting.** Convert the static mesh to a `ProceduralMeshComponent` (enable "Allow CPU Access"), then call `UKismetProceduralMeshLibrary::SliceProceduralMesh` with `CreateOtherHalf = true` and `CapOption = CreateNewSectionForCap`. Give the cap section the cake material. Simulate physics on the other half, with a 20 cm impulse.
- **Material.** Build the cross-section in the cap material from `LocalPosition` (Transform Position, World to Local):
  - bands with `Frac` on Y;
  - pores with the `Voronoi` noise function;
  - the frosting rim from distance to the cap edge, by baking edge distance into the cap's UVs, or by using `DistanceToNearestSurface` with mesh distance fields on.
- **Hit-stop.** `UGameplayStatics::SetGlobalTimeDilation(0.0001)` for 0.08 s (using real time), then 0.3 for 0.25 s.
- **Crumbs.** A Niagara mesh-particle system, with collision on and a 300 cap.

## Godot 4

- **Cutting.** There is no built-in slicer. Either:
  - port the `splitTriangles` / `triangulateCap` functions from cake.js to GDScript using `ArrayMesh` and `Geometry2D.triangulate_polygon` for the caps; or
  - use a community slicer such as "Godot-Mesh-Slicer".
- **Shader.** Use a spatial shader on the cap surface that reads `VERTEX` in object space (pass it as a varying from `vertex()`), with the same band, Voronoi-pore and rim logic as cake.js's GLSL (`cakeSection()` ports almost line for line).
- **Hit-stop.** `Engine.time_scale`.
- **Crumbs.** `GPUParticles3D` with a mesh and collision.

## Babylon.js

- **Cutting.** Use `CSG2`: intersect and subtract a large box aligned to the cut plane to get the two halves. Use a `MultiMaterial` so the faces created by the box get the cake material.
- **Shader.** A `ShaderMaterial` or `NodeMaterial` for the cross-section, using the GLSL from cake.js as is (object-space position from a varying).
- **Hit-stop.** Scale `scene.getAnimationRatio()`-driven updates, or your own `dt`.

## PlayCanvas

- **Cutting.** Port cake.js's slicer (it only uses arrays of positions, normals and UVs), and create the meshes with `pc.Mesh.setPositions` / `setNormals` / `setUvs`.
- **Shader.** Use a custom shader chunk (override `diffusePS`) with the GLSL from cake.js.
- **Hit-stop.** Scale `app.timeScale`.

## 2D engines (Phaser, PixiJS, Godot 2D)

- **Cutting.** Split the sprite along the swing line: draw it twice, masked by the two half-planes, and push the halves apart along the line's normal.
- **Cake.** Fill the cut edge with a strip of cake texture: horizontal pink and cream bands with a red jam stripe and a white frosting line along the edge. Draw it procedurally with `Graphics`, with no image files.
- **Crumbs.** Small round sprites with gravity and one bounce.
