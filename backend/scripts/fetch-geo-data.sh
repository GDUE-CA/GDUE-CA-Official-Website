#!/usr/bin/env bash
# 下载 IP 地理数据库到 backend/app/data；大二进制不再入库。
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATA_DIR="$(cd "$SCRIPT_DIR/.." && pwd)/app/data"
mkdir -p "$DATA_DIR"

verify_sha256() {
  local file="$1" expected="${2:-}"
  [[ -z "$expected" ]] && { echo "  (未配置 SHA256，跳过校验：$file)"; return 0; }
  local actual
  actual="$(sha256sum "$file" | awk '{print $1}')"
  if [[ "$actual" != "$expected" ]]; then
    echo "✗ SHA256 不匹配：$file 期望=$expected 实际=$actual" >&2
    exit 1
  fi
  echo "  SHA256 校验通过：$file"
}

echo "==> 下载 ip2region.xdb"
curl -fsSL --retry 3 \
  "https://raw.githubusercontent.com/lionsoul2014/ip2region/master/data/ip2region.xdb" \
  -o "$DATA_DIR/ip2region.xdb"
verify_sha256 "$DATA_DIR/ip2region.xdb" "${IP2REGION_SHA256:-}"

if [[ -z "${MAXMIND_LICENSE_KEY:-}" ]]; then
  echo "⚠ 未设置 MAXMIND_LICENSE_KEY，跳过 GeoLite2-City.mmdb。" >&2
  echo "  GeoLite2 需要免费许可证：https://www.maxmind.com/en/geolite2/signup" >&2
  echo "  设置后重新执行本脚本即可（后端在本地库缺失时会降级为纯本地规则）。" >&2
  exit 0
fi

echo "==> 下载 GeoLite2-City.mmdb"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
curl -fsSL --retry 3 \
  "https://download.maxmind.com/app/geoip_download?edition_id=GeoLite2-City&license_key=${MAXMIND_LICENSE_KEY}&suffix=tar.gz" \
  -o "$tmp/geo.tar.gz"
tar -xzf "$tmp/geo.tar.gz" -C "$tmp"
find "$tmp" -name 'GeoLite2-City.mmdb' -exec cp {} "$DATA_DIR/GeoLite2-City.mmdb" \;
verify_sha256 "$DATA_DIR/GeoLite2-City.mmdb" "${GEOLITE2_SHA256:-}"

# 过期告警：本地库超过 90 天未更新时给出明确提示（不阻断部署）
if [[ -f "$DATA_DIR/GeoLite2-City.mmdb" ]] && [[ $(find "$DATA_DIR/GeoLite2-City.mmdb" -mtime +90) ]]; then
  echo "⚠ GeoLite2-City.mmdb 已超过 90 天未更新，请重新执行本脚本" >&2
fi
echo "✅ 地理数据库已就绪：$DATA_DIR"
