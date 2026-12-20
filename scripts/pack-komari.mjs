// 将构建产物与 komari-theme.json、preview.png 打包为 Komari 后台可直接导入的规范 ZIP。
// 全程使用 POSIX `/` 路径分隔符、UTF-8 文件名标志与标准 Deflate 压缩，确保 Linux/Windows 均可无误解压。
import { createHash } from "node:crypto"
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { deflateRawSync } from "node:zlib"

const root = join(import.meta.dirname, "..")

const fail = (why) => {
  console.error(`✗ ${why}`)
  process.exit(1)
}

const manifest = JSON.parse(readFileSync(join(root, "komari-theme.json"), "utf8"))
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
if (!manifest.short || manifest.short === "default" || !/^[A-Za-z0-9_-]+$/.test(manifest.short)) {
  fail("komari-theme.json: short 字段无效或为保留名 default")
}
if (manifest.version !== pkg.version) {
  fail(`版本不一致：package.json ${pkg.version}，komari-theme.json ${manifest.version}`)
}

try {
  statSync(join(root, "dist/index.html"))
} catch {
  fail("没有 dist/index.html，请先运行 npm run build")
}

const files = ["komari-theme.json"]
try {
  if (manifest.preview) {
    statSync(join(root, manifest.preview))
    files.push(manifest.preview)
  }
} catch {
  fail(`找不到预览图：${manifest.preview}`)
}

const walk = (dir) => {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const rel = `${dir}/${entry.name}`
    if (entry.isDirectory()) walk(rel)
    else if (entry.isFile()) files.push(rel)
    else fail(`${rel} 不是普通文件`)
  }
}
walk("dist")

// 标准 IEEE 802.3 CRC32 查找表
const crcTable = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
  crcTable[i] = c >>> 0
}
function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const now = new Date()
const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f)
const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f)

const localParts = []
const centralParts = []
let offset = 0
let rawTotal = 0

for (const rel of files) {
  const nameBuf = Buffer.from(rel, "utf8")
  const raw = readFileSync(join(root, rel))
  rawTotal += raw.length
  const checksum = crc32(raw)
  const deflated = deflateRawSync(raw, { level: 9 })
  const useDeflate = deflated.length < raw.length
  const body = useDeflate ? deflated : raw
  const method = useDeflate ? 8 : 0

  // Local File Header (30 bytes + filename)
  const lfh = Buffer.alloc(30)
  lfh.writeUInt32LE(0x04034b50, 0)
  lfh.writeUInt16LE(20, 4) // version needed: 2.0
  lfh.writeUInt16LE(0x0800, 6) // UTF-8 filename flag
  lfh.writeUInt16LE(method, 8)
  lfh.writeUInt16LE(dosTime, 10)
  lfh.writeUInt16LE(dosDate, 12)
  lfh.writeUInt32LE(checksum, 14)
  lfh.writeUInt32LE(body.length, 18)
  lfh.writeUInt32LE(raw.length, 22)
  lfh.writeUInt16LE(nameBuf.length, 26)
  lfh.writeUInt16LE(0, 28)

  localParts.push(lfh, nameBuf, body)

  // Central Directory Header (46 bytes + filename)
  const cdh = Buffer.alloc(46)
  cdh.writeUInt32LE(0x02014b50, 0)
  cdh.writeUInt16LE((3 << 8) | 20, 4) // version made by: Unix + 2.0
  cdh.writeUInt16LE(20, 6) // version needed: 2.0
  cdh.writeUInt16LE(0x0800, 8) // UTF-8 flag
  cdh.writeUInt16LE(method, 10)
  cdh.writeUInt16LE(dosTime, 12)
  cdh.writeUInt16LE(dosDate, 14)
  cdh.writeUInt32LE(checksum, 16)
  cdh.writeUInt32LE(body.length, 20)
  cdh.writeUInt32LE(raw.length, 24)
  cdh.writeUInt16LE(nameBuf.length, 28)
  cdh.writeUInt16LE(0, 30)
  cdh.writeUInt16LE(0, 32)
  cdh.writeUInt16LE(0, 34)
  cdh.writeUInt16LE(0, 36)
  cdh.writeUInt32LE((0o100644 << 16) >>> 0, 38) // regular file 0644
  cdh.writeUInt32LE(offset, 42)

  centralParts.push(cdh, nameBuf)
  offset += lfh.length + nameBuf.length + body.length
}

const centralDir = Buffer.concat(centralParts)
const eocd = Buffer.alloc(22)
eocd.writeUInt32LE(0x06054b50, 0)
eocd.writeUInt16LE(0, 4)
eocd.writeUInt16LE(0, 6)
eocd.writeUInt16LE(files.length, 8)
eocd.writeUInt16LE(files.length, 10)
eocd.writeUInt32LE(centralDir.length, 12)
eocd.writeUInt32LE(offset, 16)
eocd.writeUInt16LE(0, 20)

const archive = Buffer.concat([...localParts, centralDir, eocd])
const outName = `${manifest.short}-theme.zip`
writeFileSync(join(root, outName), archive)

const sha256 = createHash("sha256").update(archive).digest("hex")
const MiB = 1024 * 1024
console.log(`${outName}  ${typeof manifest.name === "string" ? manifest.name : manifest.name["zh-CN"]} ${manifest.version}`)
console.log(`  ${files.length} 个文件，解压后 ${(rawTotal / MiB).toFixed(2)} MiB，压缩后 ${(archive.length / MiB).toFixed(2)} MiB`)
console.log(`  sha256 ${sha256}`)
