// How long a sound file plays, in milliseconds, read from the file itself (MP3, Ogg Vorbis or Opus, WAV): the quiz
// server holds a reveal back for the drum roll the TV plays, whichever desk or phone deck asked for the reveal (a deck
// relayed through BeerMat Online can't load the laptop's sounds to time them). 0 when it can't tell.
import {openSync, readSync, closeSync, fstatSync} from 'node:fs';

const MP3_BITRATES = {
  '1,1': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  '1,2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  '1,3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  '2,1': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  '2,2': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
MP3_BITRATES['2,3'] = MP3_BITRATES['2,2'];
const MP3_RATES = {1: [44100, 48000, 32000], 2: [22050, 24000, 16000], 2.5: [11025, 12000, 8000]};

function read(fd, position, length) {
  const buffer = Buffer.alloc(length), got = readSync(fd, buffer, 0, length, position);
  return buffer.subarray(0, got);
}

function mp3(fd, size) {
  let start = 0, head = read(fd, 0, 10);
  // An ID3v2 tag first: its size is four 7-bit bytes.
  if (head.length === 10 && head.toString('latin1', 0, 3) === 'ID3') start = 10 + ((head[6] & 0x7f) << 21 | (head[7] & 0x7f) << 14 | (head[8] & 0x7f) << 7 | (head[9] & 0x7f));
  const block = read(fd, start, 64 * 1024);
  for (let i = 0; i + 4 <= block.length; i++) {
    if (block[i] !== 0xff || (block[i + 1] & 0xe0) !== 0xe0) continue;
    const versionBits = block[i + 1] >> 3 & 3, layerBits = block[i + 1] >> 1 & 3, rateIndex = block[i + 2] >> 4, srIndex = block[i + 2] >> 2 & 3;
    if (versionBits === 1 || layerBits === 0 || rateIndex === 0 || rateIndex === 15 || srIndex === 3) continue;
    const version = versionBits === 3 ? 1 : versionBits === 2 ? 2 : 2.5, layer = 4 - layerBits, mono = (block[i + 3] >> 6) === 3;
    const sampleRate = MP3_RATES[version][srIndex], bitrate = MP3_BITRATES[`${version === 1 ? 1 : 2},${layer}`][rateIndex] * 1000;
    const samples = layer === 1 ? 384 : layer === 3 && version !== 1 ? 576 : 1152;
    // A VBR file says how many frames it has: Xing/Info after the side information, or VBRI 32 bytes in.
    const side = layer !== 3 ? 0 : version === 1 ? (mono ? 17 : 32) : (mono ? 9 : 17);
    for (const at of [i + 4 + side, i + 36]) {
      const tag = block.toString('latin1', at, at + 4);
      if ((tag === 'Xing' || tag === 'Info') && block.readUInt32BE(at + 4) & 1) return Math.round(block.readUInt32BE(at + 8) * samples / sampleRate * 1000);
      if (tag === 'VBRI') return Math.round(block.readUInt32BE(at + 14) * samples / sampleRate * 1000);
    }
    const tail = read(fd, size - 128, 3).toString('latin1') === 'TAG' ? 128 : 0;
    return Math.round((size - start - i - tail) * 8 / bitrate * 1000);
  }
  return 0;
}

function ogg(fd, size) {
  const head = read(fd, 0, 4096), vorbis = head.indexOf('\x01vorbis', 0, 'latin1'), opus = head.indexOf('OpusHead', 0, 'latin1');
  const rate = vorbis >= 0 ? head.readUInt32LE(vorbis + 12) : opus >= 0 ? 48000 : 0, preSkip = opus >= 0 ? head.readUInt16LE(opus + 10) : 0;
  if (!rate) return 0;
  // The last page's granule position is the number of samples played by its end.
  const tail = read(fd, Math.max(0, size - 65536), 65536), last = tail.lastIndexOf('OggS', tail.length, 'latin1');
  if (last < 0 || last + 14 > tail.length) return 0;
  return Math.max(0, Math.round((Number(tail.readBigInt64LE(last + 6)) - preSkip) / rate * 1000));
}

function wav(fd) {
  const head = read(fd, 0, 64 * 1024);
  let byteRate = 0;
  for (let at = 12; at + 8 <= head.length;) {
    const id = head.toString('latin1', at, at + 4), length = head.readUInt32LE(at + 4);
    if (id === 'fmt ' && at + 16 <= head.length) byteRate = head.readUInt32LE(at + 16);
    if (id === 'data') return byteRate ? Math.round(length / byteRate * 1000) : 0;
    at += 8 + length + (length & 1);
  }
  return 0;
}

export function audioLength(file) {
  let fd;
  try {
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size, magic = read(fd, 0, 12).toString('latin1');
    if (magic.startsWith('OggS')) return ogg(fd, size);
    if (magic.startsWith('RIFF') && magic.slice(8) === 'WAVE') return wav(fd);
    return mp3(fd, size);
  } catch {return 0;} finally {if (fd !== undefined) closeSync(fd);}
}
