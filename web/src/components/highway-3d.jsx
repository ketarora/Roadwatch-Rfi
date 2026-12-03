import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { fmtChainage, fmtKmShort } from '../format.js';

const STRATA_META = {
  EMBANKMENT: { color: '#9a4d24', edge: '#f5a678' },
  SUBGRADE: { color: '#d98c1f', edge: '#ffd27a' },
  GSB: { color: '#e3c642', edge: '#fff2a6' },
  WMM: { color: '#3b82c4', edge: '#93c5fd' },
  DBM: { color: '#5c6b8a', edge: '#cbd5e1' },
  BC: { color: '#2b3548', edge: '#f8fafc' },
};

const STATUS_META = {
  approved: { color: '#22c58b', edge: '#86efac', label: 'Approved', emissive: '#064e3b' },
  pending: { color: '#3b82f6', edge: '#93c5fd', label: 'Under inspection', emissive: '#1e3a8a' },
  draft: { color: '#64748b', edge: '#cbd5e1', label: 'Draft', emissive: '#0f172a', opacity: 0.45 },
  rejected: { color: '#ef4444', edge: '#fda4af', label: 'Rejected', emissive: '#7f1d1d' },
  revoked: { color: '#dc2626', edge: '#f43f5e', label: 'Approval revoked', emissive: '#7f1d1d' },
};

function makeBatterPrism(len, h, bw, tw) {
  const shape = new THREE.Shape();
  shape.moveTo(-bw / 2, 0);
  shape.lineTo(bw / 2, 0);
  shape.lineTo(tw / 2, h);
  shape.lineTo(-tw / 2, h);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false, steps: 1 });
  geo.translate(0, 0, -len / 2);
  geo.rotateY(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * WebGL 3D Corridor Twin with live 3D-projected HTML Layer Badges (BC..Embankment)
 * and Station Signposts (0+000..20+000) so every stratum and gap is immediately legible.
 */
export default function Highway3DTwin({ data, windowRange, highlightRfiId = null, onProbeChainage, onOpenRfi }) {
  const hostRef = useRef(null);
  const controlsRef = useRef(null);
  const cameraRef = useRef(null);
  const animStateRef = useRef({ spin: false, explode: 1.1, sliceM: null, hoverLayerCode: null, highlightRfiId: null });
  const callbacksRef = useRef({ onProbeChainage, onOpenRfi });
  callbacksRef.current = { onProbeChainage, onOpenRfi };
  const meshesRef = useRef({});
  const layerPinRefs = useRef({});
  const stationPinRefs = useRef({});

  const [explode, setExplode] = useState(1.1);
  const [spin, setSpin] = useState(false);
  const [colorMode, setColorMode] = useState('split');
  const [hovered, setHovered] = useState(null);
  const [hoverLayerCode, setHoverLayerCode] = useState(null);
  const [sliceM, setSliceM] = useState(null);
  const [webglFailed, setWebglFailed] = useState(false);

  const viewStartM = windowRange ? windowRange[0] : data.package.start_m;
  const viewEndM = windowRange ? windowRange[1] : data.package.end_m;
  const viewSpan = Math.max(1, viewEndM - viewStartM);
  const layersOrdered = useMemo(() => [...data.layers], [data.layers]); // seq 1 -> 6

  const stations = useMemo(() => {
    const pts = [];
    for (let i = 0; i <= 4; i += 1) {
      pts.push(Math.round(viewStartM + (i / 4) * viewSpan));
    }
    return pts;
  }, [viewStartM, viewSpan]);

  useEffect(() => {
    animStateRef.current.spin = spin;
    animStateRef.current.explode = explode;
    animStateRef.current.hoverLayerCode = hoverLayerCode;
    animStateRef.current.highlightRfiId = highlightRfiId;
  }, [spin, explode, hoverLayerCode, highlightRfiId]);

  const setPreset = (preset) => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    if (preset === 'iso') {
      cam.position.set(-4.8, 5.5, 9.8);
      ctrl.target.set(0, 1.0, 0);
    } else if (preset === 'elev') {
      cam.position.set(0, 2.2, 11.4);
      ctrl.target.set(0, 1.1, 0);
    } else if (preset === 'top') {
      cam.position.set(0, 11.8, 2.0);
      ctrl.target.set(0, 0.4, 0);
    }
    ctrl.update();
  };

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      setWebglFailed(true);
      return undefined;
    }

    const H = 410;
    const W = host.clientWidth || 900;
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(W, H);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.innerHTML = '';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, W / H, 0.1, 100);
    camera.position.set(-4.8, 5.5, 9.8);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.minDistance = 5;
    controls.maxDistance = 19;
    controls.minPolarAngle = 0.16;
    controls.maxPolarAngle = 1.4;
    controls.target.set(0, 1.0, 0);
    controls.update();
    controlsRef.current = controls;

    scene.add(new THREE.AmbientLight('#e2e8f0', 0.95));
    const sun = new THREE.DirectionalLight('#ffffff', 2.0);
    sun.position.set(8, 14, 7);
    scene.add(sun);
    const rim = new THREE.DirectionalLight('#60a5fa', 0.85);
    rim.position.set(-10, 6, -6);
    scene.add(rim);

    const world = new THREE.Group();
    scene.add(world);

    const corridorLen = 12.2;
    const toX = (m) => ((m - viewStartM) / viewSpan - 0.5) * corridorLen;
    const geometries = [];
    const materials = [];
    const pickables = [];
    const layerGroups = [];

    const grid = new THREE.GridHelper(16, 20, '#334155', '#172030');
    grid.position.y = -0.04;
    world.add(grid);

    const bedGeo = new THREE.BoxGeometry(corridorLen + 0.4, 0.04, 3.2);
    const bedMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.95 });
    const bed = new THREE.Mesh(bedGeo, bedMat);
    bed.position.y = -0.02;
    world.add(bed);
    geometries.push(bedGeo);
    materials.push(bedMat);

    const widths = [2.88, 2.56, 2.26, 2.0, 1.78, 1.6];
    const heights = [0.22, 0.18, 0.18, 0.16, 0.14, 0.11];

    layersOrdered.forEach((row, layerIdx) => {
      const grp = new THREE.Group();
      const bw = widths[layerIdx] ?? 1.6;
      const h = heights[layerIdx] ?? 0.14;
      const tw = bw - h * 1.1;

      const guideGeo = makeBatterPrism(corridorLen, h, bw, tw);
      const guideEdges = new THREE.EdgesGeometry(guideGeo);
      const guideLine = new THREE.LineSegments(guideEdges, new THREE.LineBasicMaterial({ color: '#334155', transparent: true, opacity: 0.3 }));
      grp.add(guideLine);
      geometries.push(guideGeo, guideEdges);

      row.notStarted.forEach(([nsA, nsB]) => {
        const a = Math.max(viewStartM, nsA);
        const b = Math.min(viewEndM, nsB);
        if (b > a && b - a <= 1500) {
          const w = ((b - a) / viewSpan) * corridorLen;
          const cx = toX((a + b) / 2);
          const gapGeo = makeBatterPrism(Math.max(0.08, w), h, bw, tw);
          const gapEdges = new THREE.EdgesGeometry(gapGeo);
          const gapWire = new THREE.LineSegments(gapEdges, new THREE.LineBasicMaterial({ color: '#f5b82e', transparent: true, opacity: 0.95 }));
          gapWire.position.x = cx;
          grp.add(gapWire);
          geometries.push(gapGeo, gapEdges);
        }
      });

      row.segments.forEach((seg) => {
        const a = Math.max(viewStartM, seg.fromM);
        const b = Math.min(viewEndM, seg.toM);
        if (b <= a) return;
        const segLen = Math.max(0.06, ((b - a) / viewSpan) * corridorLen);
        const cx = toX((a + b) / 2);
        const meta = STATUS_META[seg.status] ?? STATUS_META.draft;
        const smeta = STRATA_META[row.layer.code] ?? { color: row.layer.color, edge: '#e2e8f0' };
        const bodyColor = colorMode === 'status' ? meta.color : smeta.color;
        const bodyEmissive = colorMode === 'strata' ? '#000000' : meta.emissive;

        const geo = makeBatterPrism(segLen, h, bw, tw);
        const mat = new THREE.MeshStandardMaterial({
          color: bodyColor,
          emissive: bodyEmissive,
          emissiveIntensity: seg.status === 'pending' ? 0.32 : seg.status === 'revoked' ? 0.52 : 0.14,
          roughness: layerIdx >= 4 ? 0.44 : 0.72,
          metalness: 0.08,
          transparent: true,
          opacity: meta.opacity ?? 1,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.x = cx;
        mesh.userData = { seg, layer: row.layer, baseEmissive: mat.emissiveIntensity, baseOpacity: meta.opacity ?? 1 };

        // Top status crown bar so layer identity (body) and approval state (cap) are both legible
        if (colorMode === 'split') {
          const capGeo = new THREE.BoxGeometry(Math.max(0.05, segLen - 0.01), 0.028, tw * 0.88);
          const capMat = new THREE.MeshBasicMaterial({ color: meta.color, transparent: true, opacity: 0.94 });
          const cap = new THREE.Mesh(capGeo, capMat);
          cap.position.set(cx, h + 0.014, 0);
          grp.add(cap);
          geometries.push(capGeo);
          materials.push(capMat);
        }

        const edgeGeo = new THREE.EdgesGeometry(geo);
        const edgeMat = new THREE.LineBasicMaterial({
          color: seg.atRisk ? '#f5b82e' : (colorMode === 'status' ? meta.edge : smeta.edge),
          transparent: true,
          opacity: seg.atRisk ? 1 : 0.78,
        });
        const wire = new THREE.LineSegments(edgeGeo, edgeMat);
        wire.position.x = cx;

        grp.add(mesh, wire);
        pickables.push(mesh);
        geometries.push(geo, edgeGeo);
        materials.push(mat, edgeMat);

        if (layerIdx === layersOrdered.length - 1 && segLen > 0.15) {
          const stripeGeo = new THREE.BoxGeometry(segLen - 0.04, 0.012, 0.055);
          const stripeMat = new THREE.MeshBasicMaterial({ color: '#facc15', transparent: true, opacity: 0.95 });
          const stripe = new THREE.Mesh(stripeGeo, stripeMat);
          stripe.position.set(cx, h + (colorMode === 'split' ? 0.032 : 0.006), 0);
          grp.add(stripe);
          geometries.push(stripeGeo);
          materials.push(stripeMat);
        }
      });

      world.add(grp);
      layerGroups.push({
        grp,
        idx: layerIdx,
        code: row.layer.code,
        anchor: new THREE.Vector3(-corridorLen / 2 - 0.38, h * 0.5, 0),
      });
    });

    const laserGeo = new THREE.PlaneGeometry(3.3, 3.1);
    const laserMat = new THREE.MeshBasicMaterial({ color: '#f5b82e', transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false });
    const laserMesh = new THREE.Mesh(laserGeo, laserMat);
    laserMesh.rotation.y = Math.PI / 2;
    laserMesh.visible = false;
    world.add(laserMesh);
    geometries.push(laserGeo);
    materials.push(laserMat);

    meshesRef.current = { pickables, laserMesh, toX };

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPos = null;
    let currentHover = null;

    const onPointerDown = (e) => { downPos = { x: e.clientX, y: e.clientY }; };
    const onPointerMove = (e) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(pickables, false);
      const hit = hits[0]?.object ?? null;

      if (hit === currentHover) return;
      if (currentHover) {
        currentHover.material.emissiveIntensity = currentHover.userData.baseEmissive;
      }
      currentHover = hit;

      if (hit) {
        hit.material.emissiveIntensity = 0.85;
        const { seg, layer } = hit.userData;
        const mid = Math.round((seg.fromM + seg.toM) / 2);
        animStateRef.current.sliceM = mid;
        setSliceM(mid);
        setHovered({ segment: seg, layer });
        callbacksRef.current.onProbeChainage?.(mid, layer, seg);
        renderer.domElement.style.cursor = 'pointer';
      } else {
        setHovered(null);
        animStateRef.current.sliceM = null;
        setSliceM(null);
        renderer.domElement.style.cursor = 'grab';
      }
    };

    const onPointerLeave = () => {
      if (currentHover) {
        currentHover.material.emissiveIntensity = currentHover.userData.baseEmissive;
        currentHover = null;
      }
      setHovered(null);
      animStateRef.current.sliceM = null;
      setSliceM(null);
      renderer.domElement.style.cursor = 'grab';
    };

    const onPointerUp = (e) => {
      if (!downPos) return;
      const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      downPos = null;
      if (dist < 5 && currentHover?.userData?.seg?.rfiId) {
        callbacksRef.current.onOpenRfi?.(currentHover.userData.seg.rfiId);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);

    const ro = new ResizeObserver(() => {
      const nw = host.clientWidth || 900;
      camera.aspect = nw / H;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, H);
    });
    ro.observe(host);

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    const proj = new THREE.Vector3();

    const animate = (t) => {
      const ex = animStateRef.current.explode;
      const hotLayer = animStateRef.current.hoverLayerCode;
      const matchRfi = animStateRef.current.highlightRfiId;
      layerGroups.forEach(({ grp, idx, code }) => {
        const isLayerHot = hotLayer === code;
        const targetY = idx * 0.34 * ex + (isLayerHot ? 0.14 : 0);
        const targetZ = isLayerHot ? 0.36 : 0;
        grp.position.y += (targetY - grp.position.y) * 0.2;
        grp.position.z += (targetZ - grp.position.z) * 0.2;
      });

      if (animStateRef.current.spin && !reduced) {
        world.rotation.y += 0.002;
      }
      if (animStateRef.current.sliceM !== null) {
        laserMesh.visible = true;
        laserMesh.position.set(toX(animStateRef.current.sliceM), 1.3, 0);
      } else {
        laserMesh.visible = false;
      }

      const pulse = reduced ? 0.5 : 0.4 + 0.3 * Math.sin(t / 380);
      pickables.forEach((m) => {
        const s = m.userData.seg;
        const inHotLayer = hotLayer && m.userData.layer.code === hotLayer;
        const isRfiMatch = matchRfi && s.rfiId === matchRfi;
        m.material.opacity = hotLayer ? (inHotLayer ? 1 : 0.25) : (m.userData.baseOpacity ?? 1);
        if (inHotLayer || isRfiMatch) {
          m.material.emissiveIntensity = 0.85;
        } else if (m !== currentHover) {
          if (s.status === 'pending' || s.status === 'revoked') {
            m.material.emissiveIntensity = m.userData.baseEmissive * (0.7 + pulse);
          } else {
            m.material.emissiveIntensity = m.userData.baseEmissive;
          }
        }
      });

      controls.update();
      scene.updateMatrixWorld(true);
      layerGroups.forEach(({ idx, code, anchor }) => {
        const el = layerPinRefs.current[code];
        if (el) {
          // Project from steady rest shelf coordinates so pins never slide out from under the cursor on hover
          proj.set(anchor.x, idx * 0.34 * ex + anchor.y, 0);
          world.localToWorld(proj);
          proj.project(camera);
          const xp = (proj.x * 0.5 + 0.5) * 100;
          const yp = (-proj.y * 0.5 + 0.5) * 100;
          el.style.left = `${Math.max(5, Math.min(92, xp))}%`;
          el.style.top = `${Math.max(8, Math.min(86, yp))}%`;
          el.style.opacity = proj.z < 1 ? '1' : '0';
          el.style.visibility = proj.z < 1 ? 'visible' : 'hidden';
        }
      });

      stations.forEach((m) => {
        const el = stationPinRefs.current[m];
        if (el) {
          proj.set(toX(m), -0.05, 1.85);
          world.localToWorld(proj);
          proj.project(camera);
          const xp = (proj.x * 0.5 + 0.5) * 100;
          const yp = (-proj.y * 0.5 + 0.5) * 100;
          el.style.left = `${Math.max(6, Math.min(94, xp))}%`;
          el.style.top = `${Math.max(10, Math.min(92, yp))}%`;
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
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      controls.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      renderer.dispose();
    };
  }, [layersOrdered, stations, viewStartM, viewEndM, viewSpan, colorMode]);

  return (
    <div className="twin-wrap">
      <div className="twin-toolbar">
        <strong style={{ color: '#fff', fontSize: 12.5 }}>WebGL 3D Corridor Twin</strong>
        <label>
          Strata separation
          <input type="range" min="0.45" max="2.1" step="0.05" value={explode}
            onChange={(e) => setExplode(Number(e.target.value))} />
        </label>
        <div className="row" style={{ gap: 4 }}>
          {[
            ['split', 'Layer + Status'],
            ['strata', 'Layer Colors'],
            ['status', 'Status Only'],
          ].map(([key, label]) => (
            <button key={key} type="button" className={`specimen-btn ${colorMode === key ? 'active' : ''}`} onClick={() => setColorMode(key)}>
              {label}
            </button>
          ))}
        </div>
        <div className="spacer" />
        <button type="button" className={`specimen-btn ${spin ? 'active' : ''}`} onClick={() => setSpin((v) => !v)}>
          {spin ? 'Pause Spin' : '3D Spin'}
        </button>
        <button type="button" className="specimen-btn" onClick={() => setPreset('iso')}>Isometric</button>
        <button type="button" className="specimen-btn" onClick={() => setPreset('elev')}>Elevation</button>
        <button type="button" className="specimen-btn" onClick={() => setPreset('top')}>Top Plan</button>
      </div>

      {webglFailed ? (
        <div className="empty" style={{ height: 410, color: '#94a3b8' }}>
          <strong>3D WebGL unavailable in this browser context</strong>
          <span>Use the 2D Chainage Matrix and Live Cross-Section below.</span>
        </div>
      ) : (
        <div style={{ position: 'relative' }}>
          <div ref={hostRef} className="twin-canvas" style={{ height: 410 }} />
          {/* Live 3D-projected layer tags + kilometer station signposts */}
          <div className="specimen-pins" aria-hidden="true">
            {layersOrdered.map((row) => (
              <button
                key={row.layer.id}
                type="button"
                ref={(el) => { layerPinRefs.current[row.layer.code] = el; }}
                className={`specimen-pin ${(hovered?.layer?.id === row.layer.id || hoverLayerCode === row.layer.code) ? 'active' : ''}`}
                style={{ pointerEvents: 'auto' }}
                onMouseEnter={() => setHoverLayerCode(row.layer.code)}
                onMouseLeave={() => setHoverLayerCode(null)}
              >
                <i style={{ background: row.layer.color }} />
                <span>{row.layer.seq}. {row.layer.code}</span>
              </button>
            ))}
            {stations.map((m) => (
              <div
                key={m}
                ref={(el) => { stationPinRefs.current[m] = el; }}
                className="station-pin"
              >
                {fmtChainage(m)}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="specimen-chips">
        {[...layersOrdered].reverse().map((row) => (
          <button
            key={row.layer.id}
            type="button"
            className={`specimen-chip ${(hovered?.layer?.id === row.layer.id || hoverLayerCode === row.layer.code) ? 'active' : ''}`}
            onMouseEnter={() => setHoverLayerCode(row.layer.code)}
            onMouseLeave={() => setHoverLayerCode(null)}
          >
            <i style={{ background: row.layer.color }} />
            <span>{row.layer.seq}.{row.layer.code === 'EMBANKMENT' ? 'EMB' : row.layer.code === 'SUBGRADE' ? 'SUB' : row.layer.code} · {fmtKmShort(row.approvedKm)}km</span>
          </button>
        ))}
      </div>

      <div className="twin-foot">
        <div className="twin-hud-inline">
          {hovered ? (
            <div className="row" style={{ gap: 10 }}>
              <span className="swatch" style={{ background: hovered.layer.color }} />
              <div>
                <div className="mono" style={{ fontWeight: 600, color: '#fff' }}>
                  {hovered.segment.rfiCode} · {hovered.segment.range}
                </div>
                <div className="tiny" style={{ color: '#cbd5e1' }}>
                  {hovered.layer.name} · {STATUS_META[hovered.segment.status]?.label ?? hovered.segment.status}
                  {' '}({fmtKmShort(hovered.segment.lengthKm)} km)
                  {hovered.segment.atRisk ? ' · AT RISK · click to inspect' : ' · click prism to open'}
                </div>
              </div>
            </div>
          ) : (
            <div>
              <span className="mono" style={{ color: '#f5b82e' }}>
                {sliceM !== null ? fmtChainage(sliceM) : `${fmtChainage(viewStartM)}–${fmtChainage(viewEndM)}`}
              </span>
              <span style={{ color: '#cbd5e1', marginLeft: 8 }}>
                Top cap: Green approved · Blue inspecting · Red revoked · Amber wire gap
              </span>
            </div>
          )}
        </div>
        <div className="twin-hint-inline mono">Drag to orbit · Click any block to open RFI</div>
      </div>
    </div>
  );
}
