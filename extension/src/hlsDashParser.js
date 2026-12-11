/**
 * Browser-safe HLS (.m3u8) and MPEG-DASH (.mpd) parser for StreamDM extension.
 */
(function (root) {
  function resolveUri(uri, baseUrl) {
    try {
      return new URL(uri, baseUrl).toString();
    } catch {
      return uri;
    }
  }

  function parseAttributes(attrStr) {
    const attrs = {};
    const regex = /([A-Z0-9-]+)=("([^"]*)"|[^,]*)/gi;
    let m;
    while ((m = regex.exec(attrStr)) !== null) {
      attrs[m[1].toUpperCase()] = (m[3] !== undefined ? m[3] : m[2]).trim();
    }
    return attrs;
  }

  function formatBitrate(bps) {
    const n = Number(bps || 0);
    if (!n) return '';
    if (n >= 1000000) return `${(n / 1000000).toFixed(1)} Mbps`;
    return `${Math.round(n / 1000)} kbps`;
  }

  function qualityLabel(width, height, bandwidth) {
    const h = Number(height || 0);
    if (h >= 2160) return '2160p 4K';
    if (h >= 1440) return '1440p QHD';
    if (h >= 1080) return '1080p HD';
    if (h >= 720) return '720p HD';
    if (h > 0) return `${h}p`;
    if (bandwidth) return formatBitrate(bandwidth);
    return 'Calidad única';
  }

  function parseHlsQualities(content, baseUrl) {
    const lines = String(content || '')
      .split(/\r?\n/)
      .map((l) => l.trim());
    const isMaster = lines.some((l) => l.startsWith('#EXT-X-STREAM-INF'));
    if (!isMaster) {
      const segCount = lines.filter((l) => l && !l.startsWith('#')).length;
      return {
        isMaster: false,
        qualities: [
          {
            label: segCount > 0 ? `HLS Stream (${segCount} seg.)` : 'HLS Stream',
            url: baseUrl,
            audioUrl: null,
            width: 0,
            height: 0,
            bandwidth: 0,
            type: 'hls',
          },
        ],
      };
    }

    const audioTracks = [];
    const variants = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith('#EXT-X-MEDIA:')) {
        const attrs = parseAttributes(line.slice('#EXT-X-MEDIA:'.length));
        if (attrs.TYPE === 'AUDIO' && attrs.URI) {
          audioTracks.push({
            groupId: attrs['GROUP-ID'] || 'default',
            default: attrs.DEFAULT === 'YES',
            url: resolveUri(attrs.URI, baseUrl),
          });
        }
      } else if (line.startsWith('#EXT-X-STREAM-INF:')) {
        const attrs = parseAttributes(line.slice('#EXT-X-STREAM-INF:'.length));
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
          const p = attrs.RESOLUTION.split('x');
          width = Number(p[0]) || 0;
          height = Number(p[1]) || 0;
        }
        const bandwidth = Number(attrs.BANDWIDTH || attrs['AVERAGE-BANDWIDTH'] || 0);
        const audioGroup = attrs.AUDIO || '';
        const audioMatch =
          audioTracks.find((a) => a.groupId === audioGroup && a.default) ||
          audioTracks.find((a) => a.groupId === audioGroup) ||
          audioTracks[0];

        variants.push({
          label: qualityLabel(width, height, bandwidth),
          url: resolveUri(uriLine, baseUrl),
          audioUrl: audioMatch ? audioMatch.url : null,
          width,
          height,
          bandwidth,
          type: 'hls',
        });
      }
    }

    variants.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));
    return { isMaster: true, qualities: variants };
  }

  function parseXmlAttrs(str) {
    const out = {};
    const re = /([a-zA-Z0-9_:-]+)\s*=\s*"([^"]*)"/g;
    let m;
    while ((m = re.exec(str)) !== null) {
      out[m[1]] = m[2];
    }
    return out;
  }

  function parseDashQualities(xmlText, manifestUrl) {
    const xml = String(xmlText || '');
    const qualities = [];
    const adaptationSets = [...xml.matchAll(/<AdaptationSet([^>]*)>([\s\S]*?)<\/AdaptationSet>/gi)];
    for (const asMatch of adaptationSets) {
      const asAttrs = parseXmlAttrs(asMatch[1]);
      const asBody = asMatch[2];
      const reps = [...asBody.matchAll(/<Representation([^>]*?)(?:\/>|>[\s\S]*?<\/Representation>)/gi)];
      for (const repMatch of reps) {
        const repAttrs = { ...asAttrs, ...parseXmlAttrs(repMatch[1]) };
        const mime = (repAttrs.mimeType || '').toLowerCase();
        const ctype = (repAttrs.contentType || '').toLowerCase();
        const isVideo = ctype === 'video' || mime.startsWith('video/') || Boolean(repAttrs.width || repAttrs.height);
        if (!isVideo) continue;
        const width = Number(repAttrs.width || 0);
        const height = Number(repAttrs.height || 0);
        const bandwidth = Number(repAttrs.bandwidth || 0);
        qualities.push({
          label: qualityLabel(width, height, bandwidth),
          url: manifestUrl,
          qualityHeight: height,
          width,
          height,
          bandwidth,
          type: 'dash',
        });
      }
    }
    qualities.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));
    return { qualities };
  }

  const api = { parseHlsQualities, parseDashQualities, formatBitrate };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.StreamDMParser = api;
  }
})(typeof self !== 'undefined' ? self : this);
