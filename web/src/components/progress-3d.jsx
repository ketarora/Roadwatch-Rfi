import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { fmtKmShort } from '../format.js';

const STRATA = {
  EMBANKMENT: { color: '#9a4d24', edge: '#f5a678', short: 'EMB' },
  SUBGRADE: { color: '#d98c1f', edge: '#ffd27a', short: 'SUB' },
  GSB: { color: '#e3c642', edge: '#fff2a6', short: 'GSB' },
  WMM: { color: '#3b82c4', edge: '#93c5fd', short: 'WMM' },
  DBM: { color: '#5c6b8a', edge: '#cbd5e1', short: 'DBM' },
  BC: { color: '#2b3548', edge: '#f8fafc', short: 'BC' },
};

/**
 * Progress Dashboard Exclusive 3D Concept: Planned vs. Approved Pillar Stage.
 * Renders each pavement layer as an independent vertical telemetry column:
 * - Outer blueprint cage = 100% package ceiling
 * - Amber collar ring = planned km to date
 * - Inner glowing column = approved km (color-coded by stratum)
 * - 3D ribbon connecting approved heights across the six strata
 */
export default function ProgressChart3D({
  layers,
  totalKm = 20,
  selectedCode = 'all',
  onSelectLayer,
}) {
  const hostRef = useRef(null);
  const pinRefs = useRef({});
  const animRef = useRef({ activeCode: null, spin: false });
  const selectRef = useRef(onSelectLayer);
  selectRef.current = onSelectLayer;
  const [hoveredCode, setHoveredCode] = useState(null);
  const [spin, setSpin] = useState(false);
  const [webglError, setWebglError] = useState(false);

  const ordered = useMemo(() => [...layers].sort((a, b) => a.layer.seq - b.layer.seq), [layers]);
  const activeCode = hoveredCode ?? (selectedCode !== 'all' ? selectedCode : null);
  const activeRow = ordered.find((r) => r.layer.code === activeCode) ?? ordered[3] ?? ordered[0];

  useEffect(() => {
    animRef.current.activeCode = activeCode;
    animRef.current.spin = spin;
  }, [activeCode, spin]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !ordered.length) return undefined;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      setWebglError(true);
      return undefined;
    }

    const H = 264;
    const W = host.clientWidth || 540;
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(W, H);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.innerHTML = '';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, W / H, 0.1, 60);
    camera.position.set(0.3, 3.6, 8.2);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.enableZoom = false;
    controls.enablePan = false;
    controls.minPolarAngle = 0.35;
    controls.maxPolarAngle = 1.38;
    controls.target.set(0, 1.35, 0);
    controls.update();

    scene.add(new THREE.AmbientLight('#f1f5f9', 1.25));
    const key = new THREE.DirectionalLight('#ffffff', 2.0);
    key.position.set(6, 12, 7);
    scene.add(key);
    const fill = new THREE.DirectionalLight('#60a5fa', 0.9);
    fill.position.set(-7, 4, -5);
    scene.add(fill);

    const stage = new THREE.Group();
    scene.add(stage);

    const grid = new THREE.GridHelper(9.5, 16, '#334155', '#172030');
    grid.position.y = -0.02;
    stage.add(grid);

    const geometries = [];
    const materials = [];
    const pickables = [];
    const bars = [];

    const maxH = 3.0;
    const spacing = 1.16;
    const startX = -((ordered.length - 1) * spacing) / 2;
    const ribbonPts = [];

    ordered.forEach((row, idx) => {
      const code = row.layer.code;
      const meta = STRATA[code] ?? { color: row.layer.color, edge: '#e2e8f0', short: code };
      const x = startX + idx * spacing;

      const actualRatio = Math.max(0.03, Math.min(1, row.approvedKm / Math.max(0.1, totalKm)));
      const plannedRatio = Math.max(0.05, Math.min(1, (row.plannedToDateKm || row.approvedKm) / Math.max(0.1, totalKm)));
      const actualH = maxH * actualRatio;
      const plannedH = maxH * plannedRatio;

      const grp = new THREE.Group();
      grp.position.set(x, 0, 0);

      // 100% Target envelope blueprint wireframe
      const cageGeo = new THREE.BoxGeometry(0.68, maxH, 0.68);
      const cageEdge = new THREE.EdgesGeometry(cageGeo);
      const cageMat = new THREE.LineBasicMaterial({ color: '#334155', transparent: true, opacity: 0.42 });
      const cage = new THREE.LineSegments(cageEdge, cageMat);
      cage.position.y = maxH / 2;
      grp.add(cage);
      geometries.push(cageGeo, cageEdge);
      materials.push(cageMat);

      // Planned-to-date target collar ring
      const planGeo = new THREE.BoxGeometry(0.76, 0.045, 0.76);
      const planEdge = new THREE.EdgesGeometry(planGeo);
      const planMat = new THREE.LineBasicMaterial({ color: '#f5b82e', transparent: true, opacity: 0.9 });
      const planCollar = new THREE.LineSegments(planEdge, planMat);
      planCollar.position.y = plannedH;
      grp.add(planCollar);
      geometries.push(planGeo, planEdge);
      materials.push(planMat);

      // Approved progress illuminated solid column
      const barGeo = new THREE.BoxGeometry(0.56, actualH, 0.56);
      const barMat = new THREE.MeshStandardMaterial({
        color: meta.color,
        emissive: '#000000',
        emissiveIntensity: 0,
        roughness: 0.34,
        metalness: 0.16,
        transparent: true,
        opacity: 0.96,
      });
      const barMesh = new THREE.Mesh(barGeo, barMat);
      barMesh.position.y = actualH / 2;
      barMesh.userData = { code, baseColor: meta.color };

      const barEdgeGeo = new THREE.EdgesGeometry(barGeo);
      const barEdgeMat = new THREE.LineBasicMaterial({ color: meta.edge, transparent: true, opacity: 0.9 });
      const barWire = new THREE.LineSegments(barEdgeGeo, barEdgeMat);
      barWire.position.y = actualH / 2;

      // Crisp crown cap on top of actual bar
      const capGeo = new THREE.BoxGeometry(0.58, 0.035, 0.58);
      const capMat = new THREE.MeshBasicMaterial({ color: meta.edge, transparent: true, opacity: 0.9 });
      const cap = new THREE.Mesh(capGeo, capMat);
      cap.position.y = actualH + 0.017;

      grp.add(barMesh, barWire, cap);
      stage.add(grp);

      pickables.push(barMesh);
      geometries.push(barGeo, barEdgeGeo, capGeo);
      materials.push(barMat, barEdgeMat, capMat);

      ribbonPts.push(new THREE.Vector3(x, actualH + 0.05, 0));
      bars.push({
        grp,
        code,
        mesh: barMesh,
        wireMat: barEdgeMat,
        capMat,
        anchor: new THREE.Vector3(0, Math.max(actualH, plannedH) + (idx % 2 === 0 ? 0.34 : 0.62), 0),
        lift: 0,
      });
    });

    // Sweeping curve connecting actual achievement heights across strata
    if (ribbonPts.length >= 2) {
      const curve = new THREE.CatmullRomCurve3(ribbonPts);
      const tubeGeo = new THREE.TubeGeometry(curve, 36, 0.024, 8, false);
      const tubeMat = new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.85 });
      const tube = new THREE.Mesh(tubeGeo, tubeMat);
      stage.add(tube);
      geometries.push(tubeGeo);
      materials.push(tubeMat);
    }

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
      const hitCode = hits[0]?.object?.userData?.code ?? null;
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
      if (d < 5 && animRef.current.activeCode) {
        selectRef.current?.(animRef.current.activeCode);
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
      const w = host.clientWidth || 540;
      camera.aspect = w / H;
      camera.updateProjectionMatrix();
      renderer.setSize(w, H);
    });
    ro.observe(host);

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    const proj = new THREE.Vector3();

    const animate = (t) => {
      const hot = animRef.current.activeCode;
      if (!reduced) {
        if (animRef.current.spin && !hot) {
          stage.rotation.y += 0.0035;
        } else if (!hot) {
          stage.rotation.y = Math.sin(t * 0.00055) * 0.14;
        }
      }

      bars.forEach((b) => {
        const isHot = hot === b.code;
        const isDimmed = Boolean(hot && !isHot);
        b.lift += ((isHot ? 0.12 : 0) - b.lift) * 0.18;
        b.grp.position.y = b.lift;
        b.grp.scale.setScalar(isHot ? 1.07 : 1);

        b.mesh.material.opacity = isDimmed ? 0.34 : 0.98;
        b.mesh.material.emissive.set(isHot ? '#f8fafc' : '#000000');
        b.mesh.material.emissiveIntensity = isHot ? 0.24 : 0;
        b.wireMat.opacity = isHot ? 1 : isDimmed ? 0.28 : 0.9;
        b.capMat.opacity = isHot ? 1 : isDimmed ? 0.28 : 0.9;
      });

      controls.update();
      scene.updateMatrixWorld(true);
      bars.forEach(({ grp, code, anchor }) => {
        const el = pinRefs.current[code];
        if (el) {
          proj.set(grp.position.x, anchor.y, 0);
          stage.localToWorld(proj);
          proj.project(camera);
          const xp = (proj.x * 0.5 + 0.5) * 100;
          const yp = (-proj.y * 0.5 + 0.5) * 100;
          el.style.left = `${Math.max(8, Math.min(92, xp))}%`;
          el.style.top = `${Math.max(10, Math.min(86, yp))}%`;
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
  }, [ordered, totalKm]);

  return (
    <div className="specimen-frame">
      <div className="specimen-head">
        <div>
          <span className="mono tiny" style={{ color: '#fff', fontWeight: 600 }}>3D Planned vs. Approved Pillar Stage</span>
          <span className="tiny" style={{ color: '#94a3b8', marginLeft: 8 }}>Cage = {fmtKmShort(totalKm)} km · Ring = plan · Bar = approved</span>
        </div>
        <button type="button" className={`specimen-btn ${spin ? 'active' : ''}`} onClick={() => setSpin((v) => !v)}>
          {spin ? 'Pause' : 'Orbit'}
        </button>
      </div>

      <div style={{ position: 'relative' }}>
        {webglError ? (
          <div className="specimen-fallback mono tiny">3D pillar stage requires WebGL</div>
        ) : (
          <div ref={hostRef} className="specimen-canvas" style={{ height: 264 }} />
        )}

        {!webglError && (
          <div className="specimen-pins" aria-hidden="true">
            {ordered.map((row) => {
              const s = STRATA[row.layer.code] ?? { color: row.layer.color, edge: '#fff', short: row.layer.code };
              const hot = activeCode === row.layer.code;
              return (
                <button
                  key={row.layer.id}
                  type="button"
                  ref={(el) => { pinRefs.current[row.layer.code] = el; }}
                  className={`specimen-pin ${hot ? 'active' : ''}`}
                  style={{ pointerEvents: 'auto' }}
                  onMouseEnter={() => setHoveredCode(row.layer.code)}
                  onMouseLeave={() => setHoveredCode(null)}
                  onClick={() => onSelectLayer?.(row.layer.code)}
                >
                  <i style={{ background: s.color, borderColor: s.edge }} />
                  <span>{row.layer.seq}.{s.short} {row.pct.toFixed(0)}%</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="specimen-chips">
        {ordered.map((row) => {
          const s = STRATA[row.layer.code] ?? { color: row.layer.color, edge: '#fff', short: row.layer.code };
          const hot = activeCode === row.layer.code;
          return (
            <button
              key={row.layer.id}
              type="button"
              className={`specimen-chip ${hot ? 'active' : ''}`}
              onMouseEnter={() => setHoveredCode(row.layer.code)}
              onMouseLeave={() => setHoveredCode(null)}
              onClick={() => onSelectLayer?.(row.layer.code)}
            >
              <i style={{ background: s.color, borderColor: s.edge }} />
              <span>{row.layer.seq}.{s.short}</span>
            </button>
          );
        })}
      </div>

      {activeRow && (
        <div className="specimen-foot">
          <div className="row" style={{ gap: 7, minWidth: 0 }}>
            <span className="swatch" style={{ background: (STRATA[activeRow.layer.code] ?? activeRow.layer).color }} />
            <span className="mono tiny" style={{ color: '#fff', fontWeight: 600 }}>
              {activeRow.layer.seq}. {activeRow.layer.name}
            </span>
            <span className="tiny truncate" style={{ color: '#cbd5e1' }}>
              · {fmtKmShort(activeRow.approvedKm)} km approved vs {fmtKmShort(activeRow.plannedToDateKm || 0)} km plan ({activeRow.pct.toFixed(1)}%)
              {activeRow.daysBehind > 0 ? ` · ${activeRow.daysBehind}d behind` : ''}
            </span>
          </div>
          <span className="tiny" style={{ color: '#94a3b8' }}>Click pillar to filter S-curve</span>
        </div>
      )}
    </div>
  );
}

