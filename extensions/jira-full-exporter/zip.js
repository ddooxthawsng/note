(function (globalObj) {
  'use strict';

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c >>> 0;
    }
    return table;
  })();

  /** Compute IEEE 802.3 CRC-32 for a Uint8Array. */
  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  /** Encode Date into MS-DOS time/date fields. */
  function toDosDateTime(date) {
    const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
    const year = Math.max(1980, d.getFullYear());
    const dosTime =
      ((d.getHours() & 0x1f) << 11) |
      ((d.getMinutes() & 0x3f) << 5) |
      ((d.getSeconds() >> 1) & 0x1f);
    const dosDate =
      (((year - 1980) & 0x7f) << 9) |
      (((d.getMonth() + 1) & 0x0f) << 5) |
      (d.getDate() & 0x1f);
    return { dosTime, dosDate };
  }

  const MAX_ZIP32_BYTES = 0xffffffff;
  const textEncoder = new TextEncoder();

  /** Streaming STORE-only ZIP archive builder with UTF-8 filename support. */
  class ZipWriter {
    constructor() {
      this.parts = [];
      this.centralRecords = [];
      this.offset = 0;
    }

    /** Add a file entry (string, Uint8Array, or ArrayBuffer) to the archive. */
    addFile(rawPath, data, mtime = new Date()) {
      const normalizedPath = String(rawPath || '')
        .replace(/\\/g, '/')
        .replace(/^\/+/, '');
      if (!normalizedPath) {
        throw new Error('Zip entry path must not be empty.');
      }

      let payload;
      if (typeof data === 'string') {
        payload = textEncoder.encode(data);
      } else if (data instanceof Uint8Array) {
        payload = data;
      } else if (data instanceof ArrayBuffer) {
        payload = new Uint8Array(data);
      } else {
        throw new Error(`Unsupported ZIP payload type for ${normalizedPath}`);
      }

      const nameBytes = textEncoder.encode(normalizedPath);
      const localHeaderSize = 30 + nameBytes.length;
      const centralSize = 46 + nameBytes.length;
      // ponytail: standard 32-bit ZIP limit 4GB, upgrade to ZIP64 only if exports exceed 4GB
      if (this.offset + localHeaderSize + payload.byteLength + centralSize > MAX_ZIP32_BYTES) {
        throw new Error('ZIP archive exceeds 4GB standard 32-bit ZIP limit.');
      }

      const crc = crc32(payload);
      const { dosTime, dosDate } = toDosDateTime(mtime);
      const localHeader = new Uint8Array(localHeaderSize);
      const view = new DataView(localHeader.buffer);

      view.setUint32(0, 0x04034b50, true); // Local file header signature
      view.setUint16(4, 20, true);         // Version needed (2.0)
      view.setUint16(6, 0x0800, true);     // UTF-8 filename flag
      view.setUint16(8, 0, true);          // Compression method: STORE
      view.setUint16(10, dosTime, true);
      view.setUint16(12, dosDate, true);
      view.setUint32(14, crc, true);
      view.setUint32(18, payload.byteLength, true);
      view.setUint32(22, payload.byteLength, true);
      view.setUint16(26, nameBytes.length, true);
      view.setUint16(28, 0, true);         // Extra field length
      localHeader.set(nameBytes, 30);

      const entryOffset = this.offset;
      this.parts.push(localHeader, payload);
      this.offset += localHeaderSize + payload.byteLength;

      this.centralRecords.push({
        nameBytes,
        crc,
        dosTime,
        dosDate,
        size: payload.byteLength,
        offset: entryOffset,
      });
    }

    /** Finalize Central Directory and EOCD and return a ZIP Blob. */
    buildBlob() {
      const centralParts = [];
      let centralSize = 0;

      for (const rec of this.centralRecords) {
        const header = new Uint8Array(46 + rec.nameBytes.length);
        const view = new DataView(header.buffer);

        view.setUint32(0, 0x02014b50, true); // Central directory signature
        view.setUint16(4, 20, true);         // Version made by
        view.setUint16(6, 20, true);         // Version needed
        view.setUint16(8, 0x0800, true);     // UTF-8 filename flag
        view.setUint16(10, 0, true);         // Compression method: STORE
        view.setUint16(12, rec.dosTime, true);
        view.setUint16(14, rec.dosDate, true);
        view.setUint32(16, rec.crc, true);
        view.setUint32(20, rec.size, true);
        view.setUint32(24, rec.size, true);
        view.setUint16(28, rec.nameBytes.length, true);
        view.setUint16(30, 0, true);         // Extra field length
        view.setUint16(32, 0, true);         // Comment length
        view.setUint16(34, 0, true);         // Disk number start
        view.setUint16(36, 0, true);         // Internal file attrs
        view.setUint32(38, 0, true);         // External file attrs
        view.setUint32(42, rec.offset, true);
        header.set(rec.nameBytes, 46);

        centralParts.push(header);
        centralSize += header.byteLength;
      }

      // ponytail: standard 32-bit ZIP limit 4GB, upgrade to ZIP64 only if exports exceed 4GB
      if (this.offset + centralSize + 22 > MAX_ZIP32_BYTES || this.centralRecords.length > 0xffff) {
        throw new Error('ZIP central directory exceeds 32-bit ZIP limits.');
      }

      const eocd = new Uint8Array(22);
      const eocdView = new DataView(eocd.buffer);
      eocdView.setUint32(0, 0x06054b50, true); // EOCD signature
      eocdView.setUint16(4, 0, true);          // Disk number
      eocdView.setUint16(6, 0, true);          // Start disk
      eocdView.setUint16(8, this.centralRecords.length, true);
      eocdView.setUint16(10, this.centralRecords.length, true);
      eocdView.setUint32(12, centralSize, true);
      eocdView.setUint32(16, this.offset, true);
      eocdView.setUint16(20, 0, true);         // ZIP comment length

      return new Blob([...this.parts, ...centralParts, eocd], { type: 'application/zip' });
    }
  }

  if (globalObj && !globalObj.__JiraZipWriter) {
    globalObj.__JiraZipWriter = ZipWriter;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { ZipWriter, crc32 };
  }
})(typeof window !== 'undefined' ? window : globalThis);
