import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

const DEFAULT_LAYERS = [
  { code: 'EMBANKMENT', short: '1. EMB', name: 'Embankment', seq: 1, pct: 60, color: '#9a4d24', edge: '#f5a678', note: '900+ mm · 12.0 km · compacted earthwork base' },
  { code: 'SUBGRADE', short: '2. SUB', name: 'Subgrade', seq: 2, pct: 56, color: '#d98c1f', edge: '#ffd27a', note: '500 mm · 11.2 km · OMC & 98% MDD verified' },
  { code: 'GSB', short: '3. GSB', name: 'Granular Sub-Base', seq: 3, pct: 56, color: '#e3c642', edge: '#fff2a6', note: '200 mm · 11.2 km · 200 m gap at 10+500–10+700', gap: true },
  { code: 'WMM', short: '4. WMM', name: 'Wet Mix Macadam', seq: 4, pct: 30, color: '#3b82c4', edge: '#93c5fd', note: '250 mm · 6.00 km · blocked over GSB gap' },
  { code: 'DBM', short: '5. DBM', name: 'Dense Bituminous Macadam', seq: 5, pct: 12.5, color: '#5c6b8a', edge: '#cbd5e1', note: '75 mm · 2.50 km · 0.50 km revoked (DBM-114)', revoked: true },
  { code: 'BC', short: '6. BC', name: 'Bituminous Concrete', seq: 6, pct: 5, color: '#2b3548', edge: '#f8fafc', note: '40 mm · 1.00 km · wearing course · at risk', atRisk: true },
];

function makeBatterGeometry(length, height, bottomW, topW) {
  const shape = new THREE.Shape();
  shape.moveTo(-bottomW / 2, 0);
  shape.lineTo(bottomW / 2, 0);
  shape.lineTo(topW / 2, height);
  shape.lineTo(-topW / 2, height);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, { depth: length, bevelEnabled: false, steps: 1 });
  geo.translate(0, 0, -length / 2);
  geo.rotateY(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Interactive WebGL 3D Highway Pavement Specimen.
 * - Exploded strata by default so all 6 distinct layers are immediately legible
 * - Alternating non-overlapping 3D-projected leader tags + persistent layer pill selector
 * - Dramatic CAD drawer pull-out + rim glow + isolate fade when hovering any slab or chip
 */
export default function HighwaySpecimen3D({
  layers = DEFAULT_LAYERS,
  height = 258,
  title = 'IRC-37 Pavement Structure',
}) {
  const hostRef = useRef(null);
  const labelRefs = useRef({});
  const stateRef = useRef({ explode: true, spin: false, activeCode: null });
  const [explode, setExplode] = useState(true);
  const [spin, setSpin] = useState(false);
  const [hoveredCode, setHoveredCode] = useState(null);
  const [lockedCode, setLockedCode] = useState(null);
  const [webglError, setWebglError] = useState(false);

  const ordered = useMemo(() => [...layers].sort((a, b) => a.seq - b.seq), [layers]);
  const effectiveCode = hoveredCode ?? lockedCode;
  const activeLayer = ordered.find((l) => l.code === effectiveCode) ?? ordered[2] ?? ordered[0];

  useEffect(() => {
    stateRef.current.explode = explode;
    stateRef.current.spin = spin;
    stateRef.current.activeCode = effectiveCode;
  }, [explode, spin, effectiveCode]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      setWebglError(true);
      return undefined;
    }

    const w0 = host.clientWidth || 360;
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(w0, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.innerHTML = '';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, w0 / height, 0.1, 60);
    camera.position.set(4.35, 3.05, 4.9);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.enableZoom = false;
    controls.enablePan = false;
    controls.minPolarAngle = 0.3;
    controls.maxPolarAngle = 1.38;
    controls.target.set(0, 1.05, 0);
    controls.update();

    scene.add(new THREE.AmbientLight('#f1f5f9', 1.25));
    const keyLight = new THREE.DirectionalLight('#ffffff', 2.2);
    keyLight.position.set(6, 11, 6);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight('#93c5fd', 0.95);
    rimLight.position.set(-6, 5, -5);
    scene.add(rimLight);

    const grid = new THREE.GridHelper(7.5, 14, '#334155', '#1e293b');
    grid.position.y = -0.02;
    scene.add(grid);

    const root = new THREE.Group();
    root.rotation.y = 0.18;
    scene.add(root);

    const geometries = [];
    const materials = [];
    const pickables = [];
    const layerGroups = [];

    const fullLen = 3.8;
    const baseWidths = [2.8, 2.5, 2.22, 1.96, 1.74, 1.54];
    const heights = [0.24, 0.21, 0.21, 0.19, 0.17, 0.14];

    let curY = 0;
    ordered.forEach((layer, idx) => {
      const grp = new THREE.Group();
      const h = heights[idx] ?? 0.16;
      const bw = baseWidths[idx] ?? 1.7;
      const tw = bw - h * 1.05;
      const pct = Math.max(0.18, Math.min(1, (layer.pct ?? 50) / 100));

      const ghostGeo = makeBatterGeometry(fullLen, h, bw, tw);
      const ghostEdge = new THREE.EdgesGeometry(ghostGeo);
      const ghostMat = new THREE.LineBasicMaterial({ color: '#475569', transparent: true, opacity: 0.34 });
      const ghostLine = new THREE.LineSegments(ghostEdge, ghostMat);
      grp.add(ghostLine);
      geometries.push(ghostGeo, ghostEdge);
      materials.push(ghostMat);

      const builtLen = fullLen * pct;
      const layerMeshes = [];
      const layerEdges = [];
      const addPart = (segLen, offsetX, tint = layer.color, edgeTint = layer.edge ?? '#e2e8f0') => {
        const g = makeBatterGeometry(segLen, h, bw, tw);
        const m = new THREE.MeshStandardMaterial({
          color: tint,
          emissive: '#000000',
          emissiveIntensity: 0,
          roughness: idx >= 4 ? 0.42 : 0.68,
          metalness: idx >= 4 ? 0.14 : 0.04,
          transparent: true,
          opacity: 1,
        });
        const mesh = new THREE.Mesh(g, m);
        mesh.position.x = offsetX;
        mesh.userData = { layerCode: layer.code, baseColor: tint, edgeColor: edgeTint };
        const e = new THREE.EdgesGeometry(g);
        const edgeMat = new THREE.LineBasicMaterial({ color: edgeTint, transparent: true, opacity: 0.78 });
        const line = new THREE.LineSegments(e, edgeMat);
        line.position.x = offsetX;
        grp.add(mesh, line);
        pickables.push(mesh);
        layerMeshes.push(mesh);
        layerEdges.push({ mat: edgeMat, base: edgeTint });
        geometries.push(g, e);
        materials.push(m, edgeMat);
      };

      if (layer.gap && builtLen > 0.9) {
        const leftLen = builtLen * 0.68;
        const gapLen = 0.28;
        const rightLen = Math.max(0.24, builtLen - leftLen - gapLen);
        addPart(leftLen, -fullLen / 2 + leftLen / 2);
        addPart(rightLen, -fullLen / 2 + leftLen + gapLen + rightLen / 2);
        const voidGeo = makeBatterGeometry(gapLen - 0.02, h, bw, tw);
        const voidEdge = new THREE.EdgesGeometry(voidGeo);
        const voidMat = new THREE.LineBasicMaterial({ color: '#f43f5e' });
        const voidWire = new THREE.LineSegments(voidEdge, voidMat);
        voidWire.position.x = -fullLen / 2 + leftLen + gapLen / 2;
        grp.add(voidWire);
        geometries.push(voidGeo, voidEdge);
        materials.push(voidMat);
      } else {
        addPart(builtLen, -fullLen / 2 + builtLen / 2);
      }

      if (layer.revoked && builtLen > 0.35) {
        addPart(0.32, -fullLen / 2 + 0.36, '#dc2626', '#fecaca');
      }

      if (idx === ordered.length - 1) {
        const stripeGeo = new THREE.BoxGeometry(Math.max(0.22, builtLen - 0.08), 0.012, 0.065);
        const stripeMat = new THREE.MeshBasicMaterial({ color: '#facc15' });
        const stripe = new THREE.Mesh(stripeGeo, stripeMat);
        stripe.position.set(-fullLen / 2 + builtLen / 2, h + 0.007, 0);
        grp.add(stripe);
        geometries.push(stripeGeo);
        materials.push(stripeMat);
      }

      grp.position.y = curY;
      root.add(grp);
      // Alternating front-left vs front-right side anchor so floating badges never overlap vertically
      const onRight = idx % 2 === 0;
      const anchor = new THREE.Vector3(
        onRight ? 0.95 : -fullLen / 2 + 0.2,
        h * 0.55,
        onRight ? bw * 0.58 : -bw * 0.45,
      );
      layerGroups.push({
        grp, baseY: curY, idx, code: layer.code, meshes: layerMeshes, edges: layerEdges, anchor, slide: 0, lift: 0,
      });
      curY += h + 0.02;
    });

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPos = null;
    let lastHitCode = null;
    const onDown = (e) => { downPos = { x: e.clientX, y: e.clientY }; };
    const onMove = (e) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(pickables, false);
      const hitCode = hits[0]?.object?.userData?.layerCode ?? null;
      if (hitCode !== lastHitCode) {
        lastHitCode = hitCode;
        setHoveredCode(hitCode);
      }
      renderer.domElement.style.cursor = hitCode ? 'pointer' : 'grab';
    };
    const onUp = (e) => {
      if (!downPos) return;
      const d = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      downPos = null;
      if (d < 5 && stateRef.current.activeCode) {
        setLockedCode((cur) => (cur === stateRef.current.activeCode ? null : stateRef.current.activeCode));
      }
    };
    const onLeave = () => {
      lastHitCode = null;
      setHoveredCode(null);
      renderer.domElement.style.cursor = 'grab';
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointermove', onMove);
    renderer.domElement.addEventListener('pointerup', onUp);
    renderer.domElement.addEventListener('pointerleave', onLeave);

    const ro = new ResizeObserver(() => {
      const w = host.clientWidth || 360;
      camera.aspect = w / height;
      camera.updateProjectionMatrix();
      renderer.setSize(w, height);
    });
    ro.observe(host);

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let explodeFactor = stateRef.current.explode ? 1 : 0;
    let raf = 0;
    const proj = new THREE.Vector3();

    const animate = (t) => {
      const targetExplode = stateRef.current.explode ? 1 : 0;
      explodeFactor += (targetExplode - explodeFactor) * 0.14;
      const hot = stateRef.current.activeCode;

      if (!reduced) {
        if (stateRef.current.spin && !hot) {
          root.rotation.y += 0.004;
        } else if (!hot) {
          root.rotation.y = 0.18 + Math.sin(t * 0.0006) * 0.12;
        }
      }

      layerGroups.forEach((item) => {
        const { grp, baseY, idx, code, meshes, edges } = item;
        const isHot = hot === code;
        const isDimmed = Boolean(hot && !isHot);

        const targetSlide = isHot ? 0.52 : 0;
        const targetLift = isHot ? 0.09 : 0;
        item.slide += (targetSlide - item.slide) * 0.18;
        item.lift += (targetLift - item.lift) * 0.18;

        grp.position.y = baseY + idx * 0.24 * explodeFactor + item.lift;
        grp.position.z = item.slide;

        meshes.forEach((m) => {
          m.material.opacity = isDimmed ? 0.34 : 1;
          m.material.emissive.set(isHot ? '#f8fafc' : '#000000');
          m.material.emissiveIntensity = isHot ? 0.22 : 0;
        });
        edges.forEach((edge) => {
          edge.mat.color.set(isHot ? '#facc15' : edge.base);
          edge.mat.opacity = isHot ? 1 : isDimmed ? 0.22 : 0.78;
        });
      });

      controls.update();
      scene.updateMatrixWorld(true);
      layerGroups.forEach(({ baseY, idx, code, anchor }) => {
        const el = labelRefs.current[code];
        if (el) {
          // Project from steady exploded rest coordinates so floating badges never dodge the pointer
          proj.set(anchor.x, baseY + idx * 0.24 * explodeFactor + anchor.y, anchor.z);
          root.localToWorld(proj);
          proj.project(camera);
          const xPct = (proj.x * 0.5 + 0.5) * 100;
          const yPct = (-proj.y * 0.5 + 0.5) * 100;
          el.style.left = `${Math.max(13, Math.min(87, xPct))}%`;
          el.style.top = `${Math.max(10, Math.min(89, yPct))}%`;
          el.style.opacity = proj.z < 1 ? '1' : '0';
          el.style.visibility = proj.z < 1 ? 'visible' : 'hidden';
        }
      });

      renderer.render(scene, camera);
      raf = requestAnimationFrame(animate);
    };
    raf = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('pointerup', onUp);
      renderer.domElement.removeEventListener('pointerleave', onLeave);
      controls.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      renderer.dispose();
    };
  }, [ordered, height]);

  return (
    <div className="specimen-frame">
      <div className="specimen-head">
        <span className="mono tiny">{title}</span>
        <div className="row" style={{ gap: 5 }}>
          <button type="button" className={`specimen-btn ${explode ? 'active' : ''}`} onClick={() => setExplode((v) => !v)}>
            {explode ? 'Stack' : 'Explode'}
          </button>
          <button type="button" className={`specimen-btn ${spin ? 'active' : ''}`} onClick={() => setSpin((v) => !v)}>
            {spin ? 'Pause' : 'Spin'}
          </button>
        </div>
      </div>

      <div style={{ position: 'relative' }}>
        {webglError ? (
          <div className="specimen-fallback mono tiny">3D preview requires WebGL</div>
        ) : (
          <div ref={hostRef} className="specimen-canvas" style={{ height }} />
        )}

        {!webglError && (
          <div className="specimen-pins" aria-hidden="true">
            {ordered.map((l) => (
              <button
                key={l.code}
                type="button"
                ref={(el) => { labelRefs.current[l.code] = el; }}
                className={`specimen-pin ${effectiveCode === l.code ? 'active' : ''}`}
                onMouseEnter={() => setHoveredCode(l.code)}
                onMouseLeave={() => setHoveredCode(null)}
                onClick={() => setLockedCode((c) => (c === l.code ? null : l.code))}
                style={{ pointerEvents: 'auto' }}
              >
                <i style={{ background: l.color, borderColor: l.edge }} />
                <span>{l.seq}. {l.code === 'EMBANKMENT' ? 'EMB' : l.code === 'SUBGRADE' ? 'SUB' : l.code}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Persistent non-overlapping 6-layer CAD strata rail */}
      <div className="specimen-chips">
        {[...ordered].reverse().map((l) => (
          <button
            key={l.code}
            type="button"
            className={`specimen-chip ${effectiveCode === l.code ? 'active' : ''}`}
            onMouseEnter={() => setHoveredCode(l.code)}
            onMouseLeave={() => setHoveredCode(null)}
            onClick={() => setLockedCode((c) => (c === l.code ? null : l.code))}
          >
            <i style={{ background: l.color, borderColor: l.edge }} />
            <span>{l.seq}.{l.code === 'EMBANKMENT' ? 'EMB' : l.code === 'SUBGRADE' ? 'SUB' : l.code}</span>
          </button>
        ))}
      </div>

      <div className="specimen-foot">
        <div className="row" style={{ gap: 7, minWidth: 0 }}>
          <span className="swatch" style={{ background: activeLayer.color, border: `1px solid ${activeLayer.edge ?? '#fff'}` }} />
          <span className="mono tiny" style={{ color: '#fff', fontWeight: 600 }}>{activeLayer.seq}. {activeLayer.name}</span>
          <span className="tiny truncate" style={{ color: '#cbd5e1' }}>· {activeLayer.note}</span>
        </div>
      </div>
    </div>
  );
}
