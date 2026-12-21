const VERTEX_SHADER = `#version 300 es
in vec2 aPos;
uniform int uRotation;
out vec2 vUv;
void main() {
	vec2 d = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
	vec2 s = d;
	if (uRotation == 1) {
		s = vec2(d.y, 1.0 - d.x);
	} else if (uRotation == 2) {
		s = vec2(1.0 - d.x, 1.0 - d.y);
	} else if (uRotation == 3) {
		s = vec2(1.0 - d.y, d.x);
	}
	vUv = s;
	gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uY;
uniform sampler2D uUV;
uniform int uColorSpace;
out vec4 outColor;
void main() {
	vec3 yuv = vec3(texture(uY, vUv).r, texture(uUV, vUv).rg);
	float y = (yuv.x - 16.0 / 255.0) * (255.0 / 219.0);
	vec2 uv = yuv.yz - vec2(128.0 / 255.0);
	uv *= 255.0 / 224.0;
	vec3 rgb;
	if (uColorSpace == 1) {
		rgb = vec3(y + 1.5748 * uv.y, y - 0.1873 * uv.x - 0.4681 * uv.y, y + 1.8556 * uv.x);
	} else if (uColorSpace == 2) {
		rgb = vec3(y + 1.4746 * uv.y, y - 0.16455 * uv.x - 0.57135 * uv.y, y + 1.8814 * uv.x);
	} else {
		rgb = vec3(y + 1.402 * uv.y, y - 0.344136 * uv.x - 0.714136 * uv.y, y + 1.772 * uv.x);
	}
	outColor = vec4(clamp(rgb, 0.0, 1.0), 1.0);
}`;

/**
 * Uploads NV12 (8-bit) frames and draws them with the correct colour matrix.
 * The display rotation is baked into the shader so 90/270 degree phone videos
 * do not need a rotated CSS layer.
 */
export class YuvRenderer {
	private gl: WebGL2RenderingContext;
	private program: WebGLProgram;
	private yTexture: WebGLTexture;
	private uvTexture: WebGLTexture;
	private vao: WebGLVertexArrayObject;
	private uRotation: WebGLUniformLocation;
	private uY: WebGLUniformLocation;
	private uUV: WebGLUniformLocation;
	private uColorSpace: WebGLUniformLocation;
	private textureWidth = 0;
	private textureHeight = 0;
	private rotation = -1;
	private videoWidth = 0;
	private videoHeight = 0;

	constructor(private canvas: HTMLCanvasElement) {
		const gl = canvas.getContext('webgl2', {
			alpha: false,
			antialias: false,
			preserveDrawingBuffer: false
		});
		if (!gl) throw new Error('WebGL2 is not available for compatibility playback');
		this.gl = gl;

		const compile = (type: number, source: string): WebGLShader => {
			const shader = gl.createShader(type);
			if (!shader) throw new Error('Could not create WebGL shader');
			gl.shaderSource(shader, source);
			gl.compileShader(shader);
			if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
				const info = gl.getShaderInfoLog(shader) || 'shader compilation failed';
				gl.deleteShader(shader);
				throw new Error(`Could not compile WebGL shader: ${info}`);
			}
			return shader;
		};
		const vertex = compile(gl.VERTEX_SHADER, VERTEX_SHADER);
		const fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
		const program = gl.createProgram();
		if (!program) throw new Error('Could not create WebGL program');
		gl.attachShader(program, vertex);
		gl.attachShader(program, fragment);
		gl.linkProgram(program);
		gl.deleteShader(vertex);
		gl.deleteShader(fragment);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
			const info = gl.getProgramInfoLog(program) || 'program link failed';
			throw new Error(`Could not link WebGL program: ${info}`);
		}
		this.program = program;

		this.uRotation = gl.getUniformLocation(program, 'uRotation')!;
		this.uY = gl.getUniformLocation(program, 'uY')!;
		this.uUV = gl.getUniformLocation(program, 'uUV')!;
		this.uColorSpace = gl.getUniformLocation(program, 'uColorSpace')!;

		const vao = gl.createVertexArray();
		if (!vao) throw new Error('Could not create WebGL vertex array');
		this.vao = vao;
		gl.bindVertexArray(vao);
		const buffer = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
		gl.bufferData(
			gl.ARRAY_BUFFER,
			new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
			gl.STATIC_DRAW
		);
		const location = gl.getAttribLocation(program, 'aPos');
		gl.enableVertexAttribArray(location);
		gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);

		this.yTexture = this.createTexture();
		this.uvTexture = this.createTexture();
		this.textureWidth = 0;
		this.textureHeight = 0;

		gl.useProgram(program);
		gl.uniform1i(this.uY, 0);
		gl.uniform1i(this.uUV, 1);
		gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
		gl.disable(gl.DEPTH_TEST);
		gl.disable(gl.BLEND);
	}

	private createTexture(): WebGLTexture {
		const gl = this.gl;
		const texture = gl.createTexture();
		if (!texture) throw new Error('Could not create WebGL texture');
		gl.bindTexture(gl.TEXTURE_2D, texture);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		return texture;
	}

	render(
		data: Uint8Array,
		width: number,
		height: number,
		colorSpace: number,
		rotationDegrees: number
	): void {
		const gl = this.gl;
		const normalized = ((Math.round(rotationDegrees / 90) % 4) + 4) % 4;
		const swap = normalized % 2 === 1;
		const displayWidth = swap ? height : width;
		const displayHeight = swap ? width : height;
		if (this.canvas.width !== displayWidth || this.canvas.height !== displayHeight) {
			this.canvas.width = displayWidth;
			this.canvas.height = displayHeight;
		}
		if (
			this.videoWidth !== width ||
			this.videoHeight !== height ||
			this.textureWidth !== width ||
			this.textureHeight !== height
		) {
			this.videoWidth = width;
			this.videoHeight = height;
			this.textureWidth = width;
			this.textureHeight = height;

			gl.activeTexture(gl.TEXTURE0);
			gl.bindTexture(gl.TEXTURE_2D, this.yTexture);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, height, 0, gl.RED, gl.UNSIGNED_BYTE, null);

			gl.activeTexture(gl.TEXTURE1);
			gl.bindTexture(gl.TEXTURE_2D, this.uvTexture);
			gl.texImage2D(
				gl.TEXTURE_2D,
				0,
				gl.RG8,
				width / 2,
				height / 2,
				0,
				gl.RG,
				gl.UNSIGNED_BYTE,
				null
			);
		}

		const ySize = width * height;
		const uvSize = (width * height) / 2;
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, this.yTexture);
		gl.texSubImage2D(
			gl.TEXTURE_2D,
			0,
			0,
			0,
			width,
			height,
			gl.RED,
			gl.UNSIGNED_BYTE,
			data.subarray(0, ySize)
		);
		gl.activeTexture(gl.TEXTURE1);
		gl.bindTexture(gl.TEXTURE_2D, this.uvTexture);
		gl.texSubImage2D(
			gl.TEXTURE_2D,
			0,
			0,
			0,
			width / 2,
			height / 2,
			gl.RG,
			gl.UNSIGNED_BYTE,
			data.subarray(ySize, ySize + uvSize)
		);

		gl.viewport(0, 0, this.canvas.width, this.canvas.height);
		gl.clearColor(0, 0, 0, 1);
		gl.clear(gl.COLOR_BUFFER_BIT);
		gl.useProgram(this.program);
		gl.bindVertexArray(this.vao);
		gl.uniform1i(this.uRotation, normalized);
		gl.uniform1i(this.uColorSpace, colorSpace);
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
	}

	dispose(): void {
		const gl = this.gl;
		gl.deleteTexture(this.yTexture);
		gl.deleteTexture(this.uvTexture);
		gl.deleteVertexArray(this.vao);
		gl.deleteProgram(this.program);
	}
}
