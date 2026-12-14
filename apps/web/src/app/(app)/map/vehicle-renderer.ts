import type { Map as MlMap } from "maplibre-gl";
import type { VehicleType } from "@/lib/schemas/vehicle";
import type { MapState } from "./fleet-model";
import { vehiclePixels, type IconSize } from "./map-display";
import { vehicleMesh } from "./vehicle-mesh";

const colors: Record<MapState, [number, number, number]> = {
  moving: [0.04, 0.72, 0.36],
  stopped: [0.96, 0.16, 0.16],
  idle: [1, 0.57, 0.03],
  // Amber like the Power cut pill (core vehicle-status).
  power_cut: [0.86, 0.55, 0.05],
  parked: [0.55, 0.3, 0.95],
  offline: [0.52, 0.61, 0.73],
};

// MapLibre supplies the projected ground anchor. Keep a readable screen size at all
// map scales, but rotate the mesh, normals and ground shadow with the camera.
const vertex = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 color;
uniform vec2 screen, anchor;
uniform vec3 paint;
uniform float yaw, pitch, scale, priority, shadow;
out vec4 tint;
void main() {
  float c = cos(yaw), s = sin(yaw), cp = cos(pitch), sp = sin(pitch);
  mat2 turn = mat2(c,-s,s,c);
  vec3 p = vec3(turn*position.xy,position.z);
  vec3 n = normalize(vec3(turn*normal.xy,normal.z));
  vec3 sun = normalize(vec3(-0.6,-0.45,1.0));
  vec3 eye = vec3(0.0,-sp,cp);
  vec3 base = color.r < 0.0 ? paint : color;
  float shine = pow(max(dot(n,normalize(sun+eye)),0.0),18.0);
  float diffuse = 0.53 + 0.55*max(dot(n,sun),0.0) + 0.14*n.z;
  tint = vec4(base*diffuse + 0.32*shine,1.0);
  if (shadow > 0.0) {
    p.xy -= p.z*sun.xy*0.52;
    p.z = 0.0;
    tint = vec4(0.015,0.028,0.055,0.29);
  }
  vec2 pixel = anchor + scale*vec2(p.x, -p.y*cp-p.z*sp);
  float depth = shadow > 0.0 ? 0.9 : -dot(p,eye)*0.035-priority;
  gl_Position = vec4(pixel/screen*vec2(2,-2)+vec2(-1,1), depth, 1);
}`;
const fragment = `#version 300 es
precision mediump float;
in vec4 tint;
out vec4 pixel;
void main() { pixel = tint; }`;

interface Model {
  buffer: WebGLBuffer;
  count: number;
  length: number;
}

/** A transparent depth buffer above the map keeps vehicles visible over tall buildings.
 * Pointer events, clustering, selection and text stay in the MapLibre symbol layer. */
export function createVehicleRenderer(map: MlMap, onLoss: () => void) {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: true, depth: true });
  if (!gl) return null;
  const program = gl.createProgram();
  if (!program) return null;
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(kind);
    if (!shader) {
      gl.deleteProgram(program);
      return null;
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const location = {
    screen: uniform("screen"),
    anchor: uniform("anchor"),
    paint: uniform("paint"),
    yaw: uniform("yaw"),
    pitch: uniform("pitch"),
    scale: uniform("scale"),
    priority: uniform("priority"),
    shadow: uniform("shadow"),
  };
  const models = new Map<VehicleType, Model>();
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
  canvas.setAttribute("aria-hidden", "true");
  canvas.addEventListener("webglcontextlost", onLoss);
  map.getCanvasContainer().appendChild(canvas);
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  for (let i = 0; i < 3; i++) gl.enableVertexAttribArray(i);

  return {
    canvas,
    begin() {
      const { clientWidth: w, clientHeight: h } = map.getCanvas();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.round(w * ratio),
        height = Math.round(h * ratio);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        gl.viewport(0, 0, width, height);
      }
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform2f(location.screen, w, h);
      // A slight oblique view even on a north-up plan makes cab sides visible.
      gl.uniform1f(location.pitch, (Math.max(36, map.getPitch()) * Math.PI) / 180);
    },
    draw(type: VehicleType, state: MapState, x: number, y: number, heading: number, selected: boolean, size: IconSize) {
      let model = models.get(type);
      if (!model) {
        const { vertices, length } = vehicleMesh(type);
        const buffer = gl.createBuffer();
        if (!buffer) return;
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
        model = { buffer, count: vertices.length / 9, length };
        models.set(type, model);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, model.buffer);
      for (let i = 0; i < 3; i++) gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12);
      const scale = vehiclePixels(size, map.getZoom(), selected, model.length);
      gl.uniform1f(location.scale, scale);
      gl.uniform1f(location.priority, selected ? 0.59 : 0);
      gl.uniform1f(location.yaw, ((heading - map.getBearing()) * Math.PI) / 180);
      gl.uniform2f(location.anchor, x, y);
      gl.uniform3fv(location.paint, colors[state]);
      gl.uniform1f(location.shadow, 1);
      gl.drawArrays(gl.TRIANGLES, 0, model.count);
      gl.uniform1f(location.shadow, 0);
      gl.drawArrays(gl.TRIANGLES, 0, model.count);
    },
    destroy() {
      canvas.removeEventListener("webglcontextlost", onLoss);
      canvas.remove();
      for (const model of models.values()) gl.deleteBuffer(model.buffer);
      gl.deleteProgram(program);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
