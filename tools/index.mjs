import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
// ../formats/src/reader.ts
/** Minimal little-endian cursor over a byte array. Throws a RangeError on reads past the end. */
var ByteReader = class {
	bytes;
	view;
	pos = 0;
	constructor(bytes) {
		this.bytes = bytes;
		this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	}
	get length() {
		return this.bytes.length;
	}
	get remaining() {
		return this.bytes.length - this.pos;
	}
	need(n, what) {
		if (this.pos + n > this.bytes.length) throw new RangeError(`unexpected end of data reading ${what} at offset ${this.pos} (need ${n}, have ${this.remaining})`);
	}
	u8(what = "u8") {
		this.need(1, what);
		return this.view.getUint8(this.pos++);
	}
	s8(what = "s8") {
		this.need(1, what);
		return this.view.getInt8(this.pos++);
	}
	u16(what = "u16") {
		this.need(2, what);
		const v = this.view.getUint16(this.pos, true);
		this.pos += 2;
		return v;
	}
	s16(what = "s16") {
		this.need(2, what);
		const v = this.view.getInt16(this.pos, true);
		this.pos += 2;
		return v;
	}
	u32(what = "u32") {
		this.need(4, what);
		const v = this.view.getUint32(this.pos, true);
		this.pos += 4;
		return v;
	}
	s32(what = "s32") {
		this.need(4, what);
		const v = this.view.getInt32(this.pos, true);
		this.pos += 4;
		return v;
	}
	f32(what = "f32") {
		this.need(4, what);
		const v = this.view.getFloat32(this.pos, true);
		this.pos += 4;
		return v;
	}
	/** A view (not a copy) of the next n bytes. */
	bytesN(n, what = "bytes") {
		this.need(n, what);
		const out = this.bytes.subarray(this.pos, this.pos + n);
		this.pos += n;
		return out;
	}
};
/** Accept either a Uint8Array or an ArrayBuffer. */
function toBytes(data) {
	return data instanceof Uint8Array ? data : new Uint8Array(data);
}
// ../formats/src/writer.ts
/** Minimal growable little-endian byte writer, the counterpart of ByteReader. */
var ByteWriter = class {
	buf = /* @__PURE__ */ new Uint8Array(1024);
	view = new DataView(this.buf.buffer);
	length = 0;
	grow(n) {
		if (this.length + n <= this.buf.length) return;
		let size = this.buf.length * 2;
		while (size < this.length + n) size *= 2;
		const next = new Uint8Array(size);
		next.set(this.buf.subarray(0, this.length));
		this.buf = next;
		this.view = new DataView(next.buffer);
	}
	u8(v) {
		this.grow(1);
		this.view.setUint8(this.length, v & 255);
		this.length += 1;
		return this;
	}
	s8(v) {
		return this.u8(v);
	}
	u16(v) {
		this.grow(2);
		this.view.setUint16(this.length, v & 65535, true);
		this.length += 2;
		return this;
	}
	s16(v) {
		return this.u16(v);
	}
	u32(v) {
		this.grow(4);
		this.view.setUint32(this.length, v >>> 0, true);
		this.length += 4;
		return this;
	}
	s32(v) {
		return this.u32(v);
	}
	f32(v) {
		this.grow(4);
		this.view.setFloat32(this.length, v, true);
		this.length += 4;
		return this;
	}
	bytes(b) {
		this.grow(b.length);
		for (let i = 0; i < b.length; i++) this.buf[this.length + i] = b[i] & 255;
		this.length += b.length;
		return this;
	}
	/** Overwrite a u32 at an earlier position. */
	patchU32(pos, v) {
		this.view.setUint32(pos, v >>> 0, true);
		return this;
	}
	toBytes() {
		return this.buf.slice(0, this.length);
	}
};
// ../formats/src/text.ts
/**
* 8-bit text helpers.
*
* The specs name Windows-1252 (track author block) and ISO-8859-1 (language files). We decode every byte
* as the code point of the same value (ISO-8859-1). [CONSERVATIVE] This differs from Windows-1252 only for
* bytes 0x80..0x9F, and it is lossless: encodeLatin1(decodeLatin1(b)) gives back b, which keeps
* round-trips byte-identical. Stock files only use bytes that mean the same thing in both encodings.
*/
function decodeLatin1(bytes) {
	let s = "";
	for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
	return s;
}
/** Characters above U+00FF become '?'. */
function encodeLatin1(text) {
	const out = new Uint8Array(text.length);
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		out[i] = c <= 255 ? c : 63;
	}
	return out;
}
/** Decode a fixed-size NUL-terminated buffer: text up to the first NUL (or the whole buffer). */
function decodeFixedString(bytes) {
	const end = bytes.indexOf(0);
	return decodeLatin1(end < 0 ? bytes : bytes.subarray(0, end));
}
/**
* Encode text into a fixed-size buffer, NUL-padded. At most size − 1 characters are kept so the buffer is
* always NUL-terminated.
*/
function encodeFixedString(text, size) {
	const out = new Uint8Array(size);
	out.set(encodeLatin1(text).subarray(0, size - 1));
	return out;
}
/** Object / checkpoint / AI coordinates span 0..1024 (inclusive), 2 file units per landmap cell. */
var WORLD_UNITS = 1024;
/** Height of one heightmap / water-level step in world units. */
var HEIGHT_SCALE = .05;
/** Versions found in stock files. Others up to MAX_TRK_VERSION load with a warning. */
var TRK_VERSIONS = [
	259,
	261,
	288
];
var AUTHOR_MARKER = 65535;
/** Lap time meaning "empty slot", in centiseconds. Real laps are below this. */
var EMPTY_LAP_TIME = 6e3;
var FOOTER_MARKER = 18259;
var CAR_RECORD_BYTES = 1344;
var TrkParseError = class extends Error {};
/** A landmap word: run length in the top 12 bits, surface id in the low 4 bits. */
function decodeLandmapWord(w) {
	return {
		run: w >>> 4,
		surface: w & 15
	};
}
/** RLE-encode a 512×512 landmap the way the editor does: maximal runs capped at 4095, crossing row ends. */
function encodeLandmap(cells) {
	const words = [];
	let i = 0;
	while (i < cells.length) {
		const s = cells[i];
		let run = 1;
		while (i + run < cells.length && cells[i + run] === s && run < 4095) run++;
		words.push(run << 4 | s & 15);
		i += run;
	}
	return words;
}
/** Rotation raw value → radians. */
function rotationToRadians(raw) {
	return raw / 1e4;
}
/** Closed AI-line length in world units, truncated, as the editor stores it before the time data. */
function computeTrackLength(aiLine, worldSize) {
	let len = 0;
	for (let i = 0; i < aiLine.length; i++) {
		const p = aiLine[i];
		const q = aiLine[(i + 1) % aiLine.length];
		len += Math.hypot(q.x - p.x, q.y - p.y);
	}
	return Math.trunc(len * worldSize / WORLD_UNITS);
}
/**
* The additive checksum used by the footer and the track fingerprint: h[0..3] start at 1, and every byte b
* at absolute offset i (i < end) adds (b + 1) × (i + 1) to h[i mod 4], with u32 wrap-around.
*/
function trkChecksum(bytes, end = bytes.length) {
	const h = [
		1,
		1,
		1,
		1
	];
	for (let i = 0; i < end; i++) h[i & 3] = h[i & 3] + Math.imul(bytes[i] + 1, i + 1) >>> 0;
	return h;
}
function parseTrkHeader(bytes) {
	const r = new ByteReader(bytes);
	const version = r.u16("version");
	if (String.fromCharCode(r.u8("magic"), r.u8("magic")) === "GR") return {
		version,
		headerless: false,
		timeDataOffset: r.u32("timeDataOffset")
	};
	r.pos = 0;
	return {
		version: 256,
		headerless: true,
		timeDataOffset: r.u32("timeDataOffset")
	};
}
function readPoint(r, what) {
	return {
		x: r.u16(`${what}.x`),
		y: r.u16(`${what}.y`)
	};
}
function readSegment(r, what) {
	return {
		a: readPoint(r, `${what}.a`),
		b: readPoint(r, `${what}.b`)
	};
}
function readSystemTime(r) {
	return {
		year: r.u16(),
		month: r.u16(),
		dayOfWeek: r.u16(),
		day: r.u16(),
		hour: r.u16(),
		minute: r.u16(),
		second: r.u16(),
		milliseconds: r.u16()
	};
}
function emptyDate() {
	return {
		year: 0,
		month: 0,
		dayOfWeek: 0,
		day: 0,
		hour: 0,
		minute: 0,
		second: 0,
		milliseconds: 0
	};
}
/** The editor's empty time-data template: all times 6000, everything else zero. */
function createEmptyRecords() {
	return Array.from({ length: 7 }, () => ({
		timeCs: EMPTY_LAP_TIME,
		name: "",
		car: new Uint8Array(CAR_RECORD_BYTES),
		date: emptyDate()
	}));
}
function readRecords(r) {
	const times = Array.from({ length: 7 }, () => r.u16("lap time"));
	const names = Array.from({ length: 7 }, () => decodeFixedString(r.bytesN(13, "record name")));
	const cars = Array.from({ length: 7 }, () => r.bytesN(CAR_RECORD_BYTES, "record car").slice());
	const dates = Array.from({ length: 7 }, () => readSystemTime(r));
	return times.map((timeCs, i) => ({
		timeCs,
		name: names[i],
		car: cars[i],
		date: dates[i]
	}));
}
function readGhostRecord(r) {
	return {
		x: r.s32("ghost.x"),
		y: r.s32("ghost.y"),
		z: r.s32("ghost.z"),
		axisA: [
			r.s8(),
			r.s8(),
			r.s8()
		],
		axisC: [
			r.s8(),
			r.s8(),
			r.s8()
		],
		pad: r.u16()
	};
}
var GHOST_RECORD_BYTES = 20;
function parseTrk(data) {
	const bytes = toBytes(data);
	const warnings = [];
	const { version, headerless, timeDataOffset } = parseTrkHeader(bytes);
	const r = new ByteReader(bytes);
	r.pos = headerless ? 4 : 8;
	if (version > 292) throw new TrkParseError(`version 0x${version.toString(16)} is newer than 0x${292 .toString(16)} (the game refuses it)`);
	if (!headerless && !TRK_VERSIONS.includes(version)) warnings.push(`unknown version 0x${version.toString(16).padStart(4, "0")}`);
	if (headerless) warnings.push("no GR header: read as headerless version 0x0100");
	if (timeDataOffset > bytes.length) throw new TrkParseError(`timeDataOffset ${timeDataOffset} is past end of file (${bytes.length})`);
	const smallCounts = version < 258;
	const worldSize = r.u8("worldSize");
	const waterLevel = r.u8("waterLevel");
	const viewAngle = r.s16("viewAngle");
	const rotation = r.s16("rotation");
	let zoom;
	let startFinishLineVisible;
	if (version >= 261) {
		zoom = r.u8("zoom");
		startFinishLineVisible = r.u8("startFinishLineVisible") !== 0;
	}
	const wordCount = r.u32("landmap word count");
	const cells = 262144;
	const landmap = new Uint8Array(cells);
	let filled = 0;
	for (let i = 0; i < wordCount; i++) {
		const { run, surface } = decodeLandmapWord(r.u16("landmap word"));
		if (filled + run > cells) throw new TrkParseError(`landmap runs overflow 512×512 at word ${i}`);
		landmap.fill(surface, filled, filled + run);
		filled += run;
	}
	if (filled !== cells) {
		landmap.fill(3, filled);
		warnings.push(`landmap runs cover ${filled} cells, expected ${cells}; the rest filled with surface 3`);
	}
	const heightmapCount = r.u16("heightmap count");
	if (heightmapCount !== 4096) warnings.push(`heightmap count ${heightmapCount}, the game reads 4096 anyway`);
	const heightmap = r.bytesN(4096, "heightmap").slice();
	const objectCount = smallCounts ? r.u8("object count") : r.u16("object count");
	const objects = [];
	for (let i = 0; i < objectCount; i++) objects.push({
		type: r.u8("object.type"),
		variant: r.u8("object.variant"),
		x: r.u16("object.x"),
		y: r.u16("object.y"),
		rotationRaw: r.u16("object.rotation")
	});
	const pitCount = r.u8("pit count");
	const pitBoxes = [];
	for (let i = 0; i < pitCount; i++) pitBoxes.push({
		x: r.u16("pit.x"),
		y: r.u16("pit.y"),
		rotationRaw: r.u16("pit.rotation")
	});
	const checkpointCount = r.u8("checkpoint count");
	const checkpoints = [];
	for (let i = 0; i < checkpointCount; i++) checkpoints.push(readSegment(r, "checkpoint"));
	let speedLimiters;
	if (version >= 288) {
		speedLimiters = [];
		const n = r.u8("speed limiter count");
		for (let i = 0; i < n; i++) speedLimiters.push(readSegment(r, "speed limiter"));
	}
	const aiCount = smallCounts ? r.u8("AI line count") : r.u16("AI line count");
	const aiLine = [];
	for (let i = 0; i < aiCount; i++) aiLine.push(readPoint(r, "AI point"));
	const aiPitCount = r.u8("AI pit line count");
	const aiPitLine = [];
	for (let i = 0; i < aiPitCount; i++) aiPitLine.push(readPoint(r, "AI pit point"));
	const lengthPos = timeDataOffset - (smallCounts ? 2 : 4);
	if (lengthPos < r.pos) throw new TrkParseError(`timeDataOffset ${timeDataOffset} points inside the track data (ends at ${r.pos})`);
	let author;
	let comment;
	const blockSize = 534;
	if (lengthPos - r.pos >= blockSize) {
		const view = new DataView(bytes.buffer, bytes.byteOffset + r.pos, blockSize);
		if (view.getUint16(0, true) === 65535 && view.getUint16(532, true) === 65535) {
			r.pos += 2;
			author = decodeFixedString(r.bytesN(30, "author"));
			comment = decodeFixedString(r.bytesN(500, "comment"));
			r.pos += 2;
		}
	}
	if (author === void 0) warnings.push("no author block");
	let unknownBeforeLength;
	if (r.pos < lengthPos) {
		unknownBeforeLength = r.bytesN(lengthPos - r.pos, "bytes before track length").slice();
		warnings.push(`${unknownBeforeLength.length} unknown bytes before the track length`);
	}
	const trackLength = smallCounts ? r.u16("track length") : r.u32("track length");
	const records = readRecords(r);
	let footer;
	let end = bytes.length;
	if (bytes.length - 20 >= r.pos) {
		const fr = new ByteReader(bytes);
		fr.pos = bytes.length - 20;
		if (fr.u32() === 18259) {
			const checksum = [
				fr.u32(),
				fr.u32(),
				fr.u32(),
				fr.u32()
			];
			const expected = trkChecksum(bytes, bytes.length - 20 + 4);
			footer = {
				checksum,
				valid: checksum.every((v, i) => v === expected[i])
			};
			if (!footer.valid) warnings.push("footer checksum does not match");
			end = bytes.length - 20;
		}
	}
	let ghost;
	if (end - r.pos >= 2) {
		const save = r.pos;
		const tickCount = r.u16("ghost tick count");
		const written = Math.floor(tickCount / 2) + 1;
		const minimum = Math.ceil(tickCount / 2);
		const room = Math.floor((end - r.pos) / GHOST_RECORD_BYTES);
		if (tickCount >= 1 && tickCount <= 5999 && room >= minimum) ghost = {
			tickCount,
			records: Array.from({ length: Math.min(written, room) }, () => readGhostRecord(r))
		};
		else r.pos = save;
	}
	let unknownAfterTimeData;
	if (r.pos < end) {
		unknownAfterTimeData = r.bytesN(end - r.pos, "trailing bytes").slice();
		warnings.push(`${unknownAfterTimeData.length} unknown bytes after the time data`);
	}
	r.pos = bytes.length;
	return {
		version,
		headerless: headerless || void 0,
		timeDataOffset,
		worldSize,
		waterLevel,
		viewAngle,
		rotation,
		zoom,
		startFinishLineVisible,
		landmap,
		heightmap,
		heightmapCount,
		objects,
		pitBoxes,
		checkpoints,
		speedLimiters,
		aiLine,
		aiPitLine,
		author,
		comment,
		unknownBeforeLength,
		trackLength,
		records,
		ghost,
		unknownAfterTimeData,
		footer,
		parsedBytes: r.pos,
		warnings
	};
}
/**
* Serialise a track. timeDataOffset is recomputed from the section sizes (as the editor does); trackLength,
* records and the author block get editor-style defaults when undefined. A parsed stock file is written
* back byte-identically.
*/
function writeTrk(track, options = {}) {
	const v = track.version;
	if (v > 292) throw new RangeError(`version 0x${v.toString(16)} is above 0x${292 .toString(16)}`);
	if (track.landmap.length !== 262144) throw new RangeError("landmap must be 512×512");
	if (track.heightmap.length !== 4096) throw new RangeError("heightmap must be 64×64");
	const smallCounts = v < 258;
	const limit = (n, max, what) => {
		if (n > max) throw new RangeError(`${what}: ${n} entries, the format allows ${max}`);
		return n;
	};
	const w = new ByteWriter();
	if (track.headerless) {
		if (v !== 256) throw new RangeError("headerless tracks must have version 0x0100");
		w.u32(0);
	} else w.u16(v).u8(71).u8(82).u32(0);
	const offsetPos = track.headerless ? 0 : 4;
	w.u8(track.worldSize).u8(track.waterLevel).s16(track.viewAngle).s16(track.rotation);
	if (v >= 261) w.u8(track.zoom ?? 105).u8(track.startFinishLineVisible ?? true ? 1 : 0);
	const words = encodeLandmap(track.landmap);
	w.u32(words.length);
	for (const word of words) w.u16(word);
	w.u16(track.heightmapCount ?? 4096).bytes(track.heightmap);
	const count = (n, max, what) => {
		if (max === 255) w.u8(limit(n, max, what));
		else w.u16(limit(n, max, what));
	};
	count(track.objects.length, smallCounts ? 255 : 65535, "objects");
	for (const o of track.objects) w.u8(o.type).u8(o.variant).u16(o.x).u16(o.y).u16(o.rotationRaw);
	w.u8(limit(track.pitBoxes.length, 255, "pits"));
	for (const p of track.pitBoxes) w.u16(p.x).u16(p.y).u16(p.rotationRaw);
	const seg = (s) => {
		w.u16(s.a.x).u16(s.a.y).u16(s.b.x).u16(s.b.y);
	};
	w.u8(limit(track.checkpoints.length, 255, "checkpoints"));
	track.checkpoints.forEach(seg);
	if (v >= 288) {
		const lim = track.speedLimiters ?? [];
		w.u8(limit(lim.length, 255, "speed limiters"));
		lim.forEach(seg);
	}
	count(track.aiLine.length, smallCounts ? 255 : 65535, "AI line");
	for (const p of track.aiLine) w.u16(p.x).u16(p.y);
	w.u8(limit(track.aiPitLine.length, 255, "AI pit line"));
	for (const p of track.aiPitLine) w.u16(p.x).u16(p.y);
	if (track.author !== void 0 || track.comment !== void 0 || track.unknownBeforeLength === void 0) {
		w.u16(AUTHOR_MARKER);
		w.bytes(encodeFixedString(track.author ?? "", 30));
		w.bytes(encodeFixedString(track.comment ?? "", 500));
		w.u16(AUTHOR_MARKER);
	}
	if (track.unknownBeforeLength) w.bytes(track.unknownBeforeLength);
	const trackLength = track.trackLength ?? computeTrackLength(track.aiLine, track.worldSize);
	if (smallCounts) w.u16(trackLength);
	else w.u32(trackLength);
	w.patchU32(offsetPos, w.length);
	const records = track.records ?? createEmptyRecords();
	if (records.length !== 7) throw new RangeError(`records must have 7 slots`);
	for (const rec of records) w.u16(rec.timeCs);
	for (const rec of records) w.bytes(encodeFixedString(rec.name, 13));
	for (const rec of records) {
		if (rec.car.length !== CAR_RECORD_BYTES) throw new RangeError(`record car must be ${CAR_RECORD_BYTES} bytes`);
		w.bytes(rec.car);
	}
	for (const { date: d } of records) w.u16(d.year).u16(d.month).u16(d.dayOfWeek).u16(d.day).u16(d.hour).u16(d.minute).u16(d.second).u16(d.milliseconds);
	if (track.ghost) {
		w.u16(track.ghost.tickCount);
		for (const g of track.ghost.records) {
			w.s32(g.x).s32(g.y).s32(g.z);
			g.axisA.forEach((a) => w.s8(a));
			g.axisC.forEach((c) => w.s8(c));
			w.u16(g.pad);
		}
	}
	if (track.unknownAfterTimeData) w.bytes(track.unknownAfterTimeData);
	if (options.footer ?? track.footer !== void 0) {
		w.u32(FOOTER_MARKER);
		const partial = w.toBytes();
		for (const h of trkChecksum(partial)) w.u32(h);
	}
	return w.toBytes();
}
Object.freeze({
	raceLength: 5,
	points: [
		9,
		6,
		4,
		2,
		1,
		0
	],
	fastestLapPoints: 1,
	tyreWear: 30,
	fuelConsumption: 30,
	damage: 30,
	fuelMass: 50,
	raceLengthUnit: 0,
	startingOrder: 1,
	resolutionWidth: 640,
	resolutionHeight: 480,
	verticalSync: 0,
	shadows: 1,
	ghostCar: 1,
	goofyReverse: 0,
	windowed: 1,
	effects: 256,
	engineVolume: 80,
	skidVolume: 80,
	effectsVolume: 80,
	language: "English",
	soundSet: "Default",
	palette: "Default"
});
Object.freeze({
	replayFrameStep: 5,
	replayLength: 10,
	videoMemory: 0,
	fasterTrackPreview: 0,
	tyreAutoSort: 1,
	viewAngle: 32767,
	rotation: 32767,
	zoom: 0,
	alternativeSpeedSetting: 0,
	screenshotWidth: 320,
	screenshotHeight: 240
});
// ../formats/src/sounds.ts
var SoundFile = {
	/** Looped during a race; volume from tyre slip. */
	Skid: "skid.wav",
	/** One-shot on impacts. */
	Damage: "damage.wav",
	/** Race start and last lap. [INFERRED] */
	Ding: "ding.wav",
	/** Race won. [INFERRED] */
	Yeah: "yeah.wav",
	/** Player low on fuel. Optional: no stock set has it, and then nothing plays. */
	Fuel: "fuel.wav",
	/** Generic looped engine sound for cars without `<car name>.wav`. */
	Engine: "engine.wav"
};
SoundFile.Skid, SoundFile.Damage, SoundFile.Ding, SoundFile.Yeah, SoundFile.Fuel;
// ../formats/src/hash.ts
/**
* Track content hash: SlopRally's identity for a track (docs/online/tracks.md, "Track identity").
*
* Unlike trackFingerprint (the original game's additive checksum), it ignores what does not change the race:
* the stored times, ghost and footer, the author block, the object records' junk byte, the file version and any
* bytes the parser did not understand. What is left is written in the 0x0120 layout and hashed with SHA-256.
*/
/** The normalised file whose SHA-256 is the content hash. */
function canonicalTrk(track) {
	return writeTrk({
		version: 288,
		worldSize: track.worldSize,
		waterLevel: track.waterLevel,
		viewAngle: track.viewAngle,
		rotation: track.rotation,
		zoom: track.zoom ?? 105,
		startFinishLineVisible: track.startFinishLineVisible ?? true,
		landmap: track.landmap,
		heightmap: track.heightmap,
		objects: track.objects.map((o) => ({
			...o,
			variant: 0
		})),
		pitBoxes: track.pitBoxes,
		checkpoints: track.checkpoints,
		speedLimiters: track.speedLimiters ?? [],
		aiLine: track.aiLine,
		aiPitLine: track.aiPitLine,
		author: "",
		comment: ""
	});
}
function hex(bytes) {
	return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
/** `sha256:<hex>` of the canonical form. Accepts a parsed track or the raw file bytes. */
async function trackContentHash(input) {
	const track = input instanceof Uint8Array ? parseTrk(input) : input;
	return `sha256:${hex(await crypto.subtle.digest("SHA-256", canonicalTrk(track)))}`;
}
/** SVG path of the closed line, scaled into a SHAPE_SIZE square; `start` is the start line. */
function shapePath(line) {
	const xs = line.map((p) => p.x), ys = line.map((p) => p.y);
	const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, height = Math.max(...ys) - y0;
	const k = 82 / Math.max(w, height, 1);
	const at = (p) => [50 + (p.x - x0 - w / 2) * k, 50 - (p.y - y0 - height / 2) * k];
	const pts = line.map(at);
	return {
		d: `M${pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}Z`,
		start: pts[0] ?? [50, 50]
	};
}
// ../formats/src/repoIndex.ts
/**
* index.json of a track repository (docs/online/track-repositories.md): written by the repository's GitHub Action with
* buildRepoIndex, read by the game with parseRepoIndex. Anyone can publish one, so nothing in it is trusted.
*/
var REPO_INDEX_FILE = "index.json";
/** Largest track file; the format's own limits stay below this. */
var MAX_TRK_BYTES = 2097152;
var MAX_NAME = 60;
var MAX_DESCRIPTION = 500;
var MAX_FILE = 200;
/** Points of the lap line kept in an entry, which keeps an entry around 1 KB. */
var SHAPE_POINTS = 64;
/** Printable, single-spaced text without direction marks, cut to `max` characters. */
function cleanText(v, max) {
	if (typeof v !== "string") return "";
	return [...v.slice(0, max * 8).replace(/\s+/g, " ").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, "").trim()].slice(0, max).join("").trim();
}
var isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
var isFile = (v) => typeof v === "string" && v.length <= MAX_FILE && /^tracks\/(?:(?!\.)[^/\\\u0000-\u001f\u007f]+\/)?(?!\.)[^/\\\u0000-\u001f\u007f]+\.trk$/i.test(v);
/** The folder a track is in, which is its group; empty for one directly in tracks/. */
var repoTrackGroup = ({ file }) => cleanText(file.split("/").slice(1, -1).join(" "), MAX_NAME);
var isShape = (v) => typeof v === "string" && v.length <= 2e3 && /^M\d{1,3}\.\d \d{1,3}\.\d(?:L\d{1,3}\.\d \d{1,3}\.\d)*Z$/.test(v);
function repoTrack(v) {
	if (typeof v !== "object" || v === null) return void 0;
	const t = v;
	const name = cleanText(t.name, MAX_NAME);
	if (!name || !isFile(t.file) || typeof t.id !== "string" || !/^sha256:[0-9a-f]{64}$/.test(t.id)) return void 0;
	if (!isInt(t.revision, 1, 99999) || !isInt(t.bytes, 1, 2097152)) return void 0;
	return {
		file: t.file,
		id: t.id,
		revision: t.revision,
		name,
		author: cleanText(t.author, MAX_NAME),
		description: cleanText(t.description, MAX_DESCRIPTION),
		lengthM: isInt(t.lengthM, 0, 1e6) ? t.lengthM : 0,
		bytes: t.bytes,
		...isShape(t.shape) ? { shape: t.shape } : {}
	};
}
/** Read an index. Entries that make no sense are left out and counted. Throws when it is not an index of this schema. */
function parseRepoIndex(text) {
	const v = JSON.parse(text);
	if (typeof v !== "object" || v === null || v.schema !== 1 || !Array.isArray(v.tracks)) throw new Error("not a track index this version can read");
	const tracks = /* @__PURE__ */ new Map();
	for (const item of v.tracks.slice(0, 500)) {
		const t = repoTrack(item);
		if (t && !tracks.has(t.file)) tracks.set(t.file, t);
	}
	return {
		index: {
			schema: 1,
			name: cleanText(v.name, MAX_NAME),
			description: cleanText(v.description, MAX_DESCRIPTION),
			tracks: [...tracks.values()]
		},
		skipped: v.tracks.length - tracks.size
	};
}
function thin(line, max) {
	return line.length <= max ? [...line] : Array.from({ length: max }, (_, i) => line[Math.floor(i * line.length / max)]);
}
/** Why nobody can race on this track; undefined when they can. */
function unplayable(track) {
	if (track.aiLine.length < 3) return "it has no AI line";
	if (track.checkpoints.length < 2) return "it needs at least 2 checkpoints";
	if (!track.objects.some((o) => o.type === 0)) return "it has no starting grid";
}
/** The track's comment. The track toolkit starts it with the name, which is shown already. */
function describe(track, name) {
	const text = cleanText(track.comment, MAX_DESCRIPTION);
	return text.startsWith(`${name}. `) ? text.slice(name.length + 2) : text;
}
/** The index of these track files. `previous`: the index before this change, for the revisions. A file with a problem is left out. */
async function buildRepoIndex(info, files, previous) {
	const problems = [];
	const tracks = [];
	const known = new Map(previous?.tracks.map((t) => [t.file, t]));
	const name = cleanText(info.name, MAX_NAME);
	if (!name) problems.push("sloprally.json: \"name\" is missing");
	if (files.length > 500) problems.push(`${files.length} tracks: a repository can have 500`);
	for (const { file, bytes } of files) try {
		if (!isFile(file)) throw new Error("its name cannot be used");
		if (bytes.length > 2097152) throw new Error(`it is larger than ${MAX_TRK_BYTES / 1024 / 1024} MB`);
		const path = file.slice(7, -4).split("/");
		const trackName = path.at(-1);
		if (path.some((n) => cleanText(n, MAX_NAME) !== n)) throw new Error(`its name and folder must have at most ${MAX_NAME} characters, with no double spaces or hidden characters`);
		const track = parseTrk(bytes);
		const why = unplayable(track);
		if (why) throw new Error(why);
		const id = await trackContentHash(track);
		const twin = tracks.find((t) => t.id === id);
		if (twin) throw new Error(`it is the same track as ${twin.file}`);
		const before = known.get(file);
		tracks.push({
			file,
			id,
			revision: !before ? 1 : before.id === id ? before.revision : before.revision + 1,
			name: trackName,
			author: cleanText(track.author, MAX_NAME),
			description: describe(track, trackName),
			lengthM: computeTrackLength(track.aiLine, track.worldSize),
			bytes: bytes.length,
			shape: shapePath(thin(track.aiLine, SHAPE_POINTS)).d
		});
	} catch (err) {
		problems.push(`${file}: ${err.message}`);
	}
	const compare = (a, b) => a.localeCompare(b, "en", { numeric: true });
	tracks.sort((a, b) => compare(repoTrackGroup(a), repoTrackGroup(b)) || compare(a.name, b.name));
	return {
		index: {
			schema: 1,
			name,
			description: cleanText(info.description, MAX_DESCRIPTION),
			tracks
		},
		problems
	};
}
WORLD_UNITS / 256;
/** King's and knight's moves: 16 directions keep the route lengths within about 3%. */
var MOVES = [];
for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
	const straight = Math.max(Math.abs(dx), Math.abs(dy)) === 1;
	const knight = Math.abs(dx) + Math.abs(dy) === 3;
	if (straight || knight) MOVES.push({
		dx,
		dy,
		length: Math.hypot(dx, dy)
	});
}
// ../tracks/src/validate.ts
/**
* Checks a track before it ships: static structure, then headless AI races with the real sim.
* Errors make a track unfit to ship; warnings are worth a look.
*/
var DRIVABLE = /* @__PURE__ */ new Set([
	0,
	1,
	4,
	5,
	6,
	7,
	8,
	9,
	10,
	11,
	12
]);
/** The structure of a track: AI line, grid, gates and pits. Fast enough to run after every edit. */
function trackIssues(track) {
	const issues = [];
	const error = (code, text, at) => void issues.push({
		code,
		level: "error",
		text,
		at
	});
	const warn = (code, text, at) => void issues.push({
		code,
		level: "warning",
		text,
		at
	});
	const k = track.worldSize / 1024;
	const surfaceAt = (x, y) => {
		const col = Math.max(0, Math.min(511, Math.floor(x / 2)));
		const row = Math.max(0, Math.min(511, Math.floor(y / 2)));
		return track.landmap[row * 512 + col];
	};
	const heightAt = (x, y) => {
		const col = Math.max(0, Math.min(63, Math.round(x / 1024 * 63)));
		const row = Math.max(0, Math.min(63, Math.round(y / 1024 * 63)));
		return track.heightmap[row * 64 + col] * HEIGHT_SCALE;
	};
	const underWater = (x, y) => track.waterLevel > 0 && heightAt(x, y) < track.waterLevel * .05;
	const ai = track.aiLine;
	let lapLengthM = 0;
	if (ai.length < 3) error("aiLine", `AI line has ${ai.length} points (needs at least 3)`);
	ai.forEach((p, i) => {
		const q = ai[(i + 1) % ai.length];
		const d = Math.hypot(q.x - p.x, q.y - p.y) * k;
		lapLengthM += d;
		if (d > 15) warn("aiGap", `AI line points ${i} and ${(i + 1) % ai.length} are ${d.toFixed(1)} m apart`, p);
		if (!DRIVABLE.has(surfaceAt(p.x, p.y))) warn("aiOffRoad", `AI line point ${i} is on grass or kerb`, p);
		if (underWater(p.x, p.y)) error("aiUnderWater", `AI line point ${i} is under water`, p);
	});
	const grid = track.objects.filter((o) => o.type === 0);
	if (grid.length !== 6) error("gridCount", `${grid.length} grid slots (needs 6)`);
	grid.forEach((g, j) => {
		if (!DRIVABLE.has(surfaceAt(g.x, g.y))) error("gridOffRoad", `grid slot ${j} is not on the track surface`, g);
		if (underWater(g.x, g.y)) error("gridUnderWater", `grid slot ${j} is under water`, g);
		if (ai.length < 2) return;
		let best = 0;
		ai.forEach((p, i) => {
			if (Math.hypot(p.x - g.x, p.y - g.y) < Math.hypot(ai[best].x - g.x, ai[best].y - g.y)) best = i;
		});
		const p = ai[best];
		const q = ai[(best + 1) % ai.length];
		const th = rotationToRadians(g.rotationRaw);
		const face = {
			x: Math.cos(th),
			y: -Math.sin(th)
		};
		const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
		if ((face.x * (q.x - p.x) + face.y * (q.y - p.y)) / len < .7) error("gridDirection", `grid slot ${j} does not face the driving direction`, g);
	});
	if (track.checkpoints.length < 2) error("gates", `${track.checkpoints.length} checkpoints (needs at least 2, the last is the finish)`);
	if (track.pitBoxes.length > 6) warn("pitBoxes", `${track.pitBoxes.length} pit boxes; the game uses only the first 6`);
	if (track.pitBoxes.length > 0 && track.aiPitLine.length < 2) error("pitLine", "pit boxes but no AI pit line");
	if (track.pitBoxes.length === 0) error("noPits", "no pit boxes: every track needs a pit lane (long races with fuel use or damage)");
	if (lapLengthM < 250) warn("shortLap", `short lap (${lapLengthM.toFixed(0)} m)`);
	if (lapLengthM > 3e3) warn("longLap", `long lap (${lapLengthM.toFixed(0)} m)`);
	return {
		issues,
		lapLengthM
	};
}
// ../tracks/src/repoIndex.ts
/**
* Writes index.json of a track repository (docs/online/track-repositories.md). scripts/track-repo bundles this into the one
* file tools/index.mjs that every repository's GitHub Action runs from the repository's root, without installing anything.
*/
/** One line on the Action's page. */
var annotate = (level, text) => console.log(`::${level}::${text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")}`);
function readPrevious() {
	if (!existsSync("index.json")) return void 0;
	try {
		return parseRepoIndex(readFileSync(REPO_INDEX_FILE, "utf8")).index;
	} catch {
		annotate("warning", `${REPO_INDEX_FILE} could not be read, so every track starts at version 1 again`);
		return;
	}
}
async function main() {
	let info;
	try {
		info = JSON.parse(readFileSync("sloprally.json", "utf8")) ?? {};
	} catch (err) {
		annotate("error", `sloprally.json: ${err.message}`);
		return false;
	}
	const paths = existsSync("tracks") ? readdirSync("tracks", {
		recursive: true,
		encoding: "utf8"
	}).filter((n) => /\.trk$/i.test(n)).map((n) => `tracks/${n.replaceAll("\\", "/")}`).sort() : [];
	const deep = paths.filter((p) => p.split("/").length > 3);
	const files = paths.filter((p) => !deep.includes(p)).map((file) => ({
		file,
		bytes: new Uint8Array(readFileSync(file))
	}));
	const { index, problems } = await buildRepoIndex(info, files, readPrevious());
	for (const p of deep) problems.push(`${p}: a group is one folder in tracks, with no folders inside it`);
	const text = `${JSON.stringify(index, null, 2)}\n`;
	if (Buffer.byteLength(text) > 1048576) problems.push("there are too many tracks for one repository");
	if (problems.length) {
		for (const p of problems) annotate("error", p);
		console.log(`${REPO_INDEX_FILE} was not changed.`);
		return false;
	}
	for (const { file, bytes } of files) {
		const seen = /* @__PURE__ */ new Set();
		for (const i of trackIssues(parseTrk(bytes)).issues) {
			if (!seen.has(i.code)) annotate("warning", `${file}: ${i.text}`);
			seen.add(i.code);
		}
	}
	writeFileSync(REPO_INDEX_FILE, text);
	for (const t of index.tracks) console.log(`${t.name} v${t.revision}, ${t.lengthM} m`);
	console.log(`${REPO_INDEX_FILE}: ${index.tracks.length} track(s)`);
	return true;
}
if (!await main()) process.exitCode = 1;
export {};
