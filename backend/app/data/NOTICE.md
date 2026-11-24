# 第三方数据声明

`backend/app/data/` 下的二进制地理数据库不入库，由 `backend/scripts/fetch-geo-data.sh`
在构建/部署期下载；本文件随源码保留，用于履行上游许可的署名要求。

## GeoLite2-City.mmdb

- 来源：MaxMind, Inc.（https://www.maxmind.com/）
- 许可：Creative Commons Attribution-ShareAlike 4.0 International（CC BY-SA 4.0）
- 说明：本站仅将其用于登录/评论记录的 IP 属地展示，不对外分发原始数据库文件。
- 获取：需免费账号与许可证密钥，设置 `MAXMIND_LICENSE_KEY` 后由脚本下载。

## ip2region.xdb

- 来源：https://github.com/lionsoul2014/ip2region （Apache-2.0）
- 说明：IPv4 离线归属地查询，作为 GeoLite2 之外的本地兜底数据源。

## 完整性校验

构建环境可设置 `IP2REGION_SHA256` 与 `GEOLITE2_SHA256`，脚本会对下载文件做 sha256 校验；
未设置时仅记录“跳过校验”，不会静默通过已知的哈希不匹配。
