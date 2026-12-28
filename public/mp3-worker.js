/* ECHO MP3 encoder worker — runs lamejs off the main thread.
   Receives transferred Float32 channel buffers, returns a transferred MP3 ArrayBuffer. */
importScripts('lamejs.min.js');

function floatTo16(f32) {
    var out = new Int16Array(f32.length);
    for (var i = 0; i < f32.length; i++) {
        var s = f32[i];
        if (s > 1) s = 1; else if (s < -1) s = -1;
        out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
}

self.onmessage = function (ev) {
    var msg = ev.data || {};
    var id = msg.id;
    try {
        if (typeof lamejs === 'undefined' || !lamejs.Mp3Encoder) {
            throw new Error('MP3 encoder not loaded');
        }
        var channels = Math.min(2, msg.channels || 1);
        var left = floatTo16(new Float32Array(msg.left));
        var right = msg.right ? floatTo16(new Float32Array(msg.right)) : null;
        var bitrate = msg.bitrate || 192;
        var encoder = new lamejs.Mp3Encoder(channels, msg.sampleRate, bitrate);
        var blockSize = 1152;
        var parts = [];
        var totalBytes = 0;
        var blocks = Math.ceil(left.length / blockSize) || 1;
        var blockIndex = 0;

        for (var i = 0; i < left.length; i += blockSize) {
            var l = left.subarray(i, i + blockSize);
            var buf = right
                ? encoder.encodeBuffer(l, right.subarray(i, i + blockSize))
                : encoder.encodeBuffer(l);
            if (buf.length > 0) {
                parts.push(new Uint8Array(buf));
                totalBytes += buf.length;
            }
            blockIndex++;
            if (blockIndex % 120 === 0) {
                self.postMessage({ id: id, type: 'progress', pct: Math.min(0.99, blockIndex / blocks) });
            }
        }
        var tail = encoder.flush();
        if (tail.length > 0) {
            parts.push(new Uint8Array(tail));
            totalBytes += tail.length;
        }
        var out = new Uint8Array(totalBytes);
        var offset = 0;
        for (var p = 0; p < parts.length; p++) {
            out.set(parts[p], offset);
            offset += parts[p].length;
        }
        self.postMessage({ id: id, type: 'done', buffer: out.buffer, size: out.length }, [out.buffer]);
    } catch (err) {
        self.postMessage({ id: id, type: 'error', message: (err && err.message) || String(err) });
    }
};
