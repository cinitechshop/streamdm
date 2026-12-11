const { URL } = require('url');

function parseAttributes(attrStr) {
  const attrs = {};
  const regex = /([A-Z0-9-]+)=("([^"]*)"|[^,]*)/gi;
  let match;
  while ((match = regex.exec(attrStr)) !== null) {
    const key = match[1].toUpperCase();
    const val = match[3] !== undefined ? match[3] : match[2];
    attrs[key] = val.trim();
  }
  return attrs;
}

function resolveUri(uri, baseUrl) {
  try {
    return new URL(uri, baseUrl).toString();
  } catch {
    return uri;
  }
}

function parseByteRange(val) {
  if (!val) return null;
  const m = String(val).match(/^(\d+)(?:@(\d+))?$/);
  if (!m) return null;
  return {
    length: Number(m[1]),
    offset: m[2] !== undefined ? Number(m[2]) : null,
  };
}

function qualityLabel(width, height, bandwidth) {
  if (height) {
    const h = Number(height);
    if (h >= 2160) return '2160p 4K';
    if (h >= 1440) return '1440p QHD';
    if (h >= 1080) return '1080p HD';
    if (h >= 720) return '720p HD';
    return `${h}p`;
  }
  if (width) {
    return `${width}w`;
  }
  if (bandwidth) {
    return `${Math.round(Number(bandwidth) / 1000)} kbps`;
  }
  return 'Auto';
}

/**
 * Parses an HLS (#EXTM3U) master or media playlist.
 */
function parseHls(content, baseUrl) {
  const lines = String(content || '')
    .split(/\r?\n/)
    .map((l) => l.trim());

  const isMaster = lines.some((l) => l.startsWith('#EXT-X-STREAM-INF'));
  const audioTracks = [];
  const variants = [];

  if (isMaster) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith('#EXT-X-MEDIA:')) {
        const attrs = parseAttributes(line.slice('#EXT-X-MEDIA:'.length));
        if (attrs.TYPE === 'AUDIO' && attrs.URI) {
          audioTracks.push({
            groupId: attrs['GROUP-ID'] || 'default',
            name: attrs.NAME || attrs.LANGUAGE || 'Audio',
            language: attrs.LANGUAGE || '',
            default: attrs.DEFAULT === 'YES',
            url: resolveUri(attrs.URI, baseUrl),
          });
        }
      } else if (line.startsWith('#EXT-X-STREAM-INF:')) {
        const attrs = parseAttributes(line.slice('#EXT-X-STREAM-INF:'.length));
        // Find next non-empty, non-comment URI line
        let uriLine = '';
        for (let j = i + 1; j < lines.length; j++) {
          if (lines[j] && !lines[j].startsWith('#')) {
            uriLine = lines[j];
            i = j;
            break;
          }
        }
        if (!uriLine) continue;

        let width = 0;
        let height = 0;
        if (attrs.RESOLUTION) {
          const parts = attrs.RESOLUTION.split('x');
          width = Number(parts[0]) || 0;
          height = Number(parts[1]) || 0;
        }
        const bandwidth = Number(attrs.BANDWIDTH || attrs['AVERAGE-BANDWIDTH'] || 0);
        const audioGroup = attrs.AUDIO || '';
        variants.push({
          url: resolveUri(uriLine, baseUrl),
          resolution: attrs.RESOLUTION || '',
          width,
          height,
          bandwidth,
          codecs: attrs.CODECS || '',
          frameRate: Number(attrs['FRAME-RATE'] || 0),
          audioGroup,
          label: qualityLabel(width, height, bandwidth),
          audioUrl: null,
        });
      }
    }

    // Pair separate audio tracks when referenced
    for (const v of variants) {
      if (v.audioGroup && audioTracks.length > 0) {
        const match =
          audioTracks.find((a) => a.groupId === v.audioGroup && a.default) ||
          audioTracks.find((a) => a.groupId === v.audioGroup) ||
          audioTracks[0];
        if (match) v.audioUrl = match.url;
      } else if (audioTracks.length > 0 && v.codecs && !v.codecs.includes('mp4a')) {
        const def = audioTracks.find((a) => a.default) || audioTracks[0];
        if (def) v.audioUrl = def.url;
      }
    }

    variants.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));
    return {
      isMaster: true,
      variants,
      audioTracks,
      segments: [],
      duration: 0,
    };
  }

  // Media playlist
  let mediaSequence = 0;
  let currentKey = { method: 'NONE', uri: null, iv: null };
  let currentMap = null;
  let nextDuration = 0;
  let nextByteRange = null;
  let lastOffset = 0;
  let totalDuration = 0;
  const segments = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;

    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      mediaSequence = Number(line.split(':')[1]) || 0;
    } else if (line.startsWith('#EXT-X-KEY:')) {
      const attrs = parseAttributes(line.slice('#EXT-X-KEY:'.length));
      const method = (attrs.METHOD || 'NONE').toUpperCase();
      currentKey = {
        method,
        uri: attrs.URI ? resolveUri(attrs.URI, baseUrl) : null,
        iv: attrs.IV || null,
      };
    } else if (line.startsWith('#EXT-X-MAP:')) {
      const attrs = parseAttributes(line.slice('#EXT-X-MAP:'.length));
      if (attrs.URI) {
        currentMap = {
          uri: resolveUri(attrs.URI, baseUrl),
          byteRange: parseByteRange(attrs.BYTERANGE),
        };
      }
    } else if (line.startsWith('#EXTINF:')) {
      const val = line.slice('#EXTINF:'.length).split(',')[0];
      nextDuration = Number(val) || 0;
    } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
      const br = parseByteRange(line.slice('#EXT-X-BYTERANGE:'.length));
      if (br) {
        if (br.offset === null) br.offset = lastOffset;
        lastOffset = br.offset + br.length;
        nextByteRange = br;
      }
    } else if (!line.startsWith('#')) {
      const idx = segments.length;
      segments.push({
        index: idx,
        sequence: mediaSequence + idx,
        url: resolveUri(line, baseUrl),
        duration: nextDuration,
        byteRange: nextByteRange,
        key: { ...currentKey },
        map: currentMap ? { ...currentMap } : null,
      });
      totalDuration += nextDuration;
      nextDuration = 0;
      nextByteRange = null;
    }
  }

  return {
    isMaster: false,
    variants: [],
    audioTracks: [],
    segments,
    duration: totalDuration,
    isFmp4: Boolean(currentMap),
  };
}

module.exports = {
  parseHls,
  parseAttributes,
  resolveUri,
};
