# 人脸通 BS 系统变更说明：人员档案开户 / 帐户类别改名 / 导入自动开户

> 变更日期：2026-12-03
> 影响范围：三个前端（PsnMgr、PsnMgr(DS)、PsnMgrDemo）+ 两个后端（NetCore、Net）+ CS 数据库结构兼容

## 一、需求与结论

| 序号 | 需求 | 结论 |
| --- | --- | --- |
| 1 | 人员档案是否加开户功能 | 加。在人员档案列表操作列增加「开户」按钮，弹窗内直接完成开户，不跳转页面 |
| 2 | 「卡类」改为「帐户类别」 | 全系统统一改名（页面、菜单、提示、错误码文案）。数据库字段 `Type_No`/`Type_Name` 不变，兼容 CS |
| 3 | 人员导入支持导入「帐户类别」并自动开户 | 导入模板增加「帐户类别」列；Excel 填了有效类别且人员未开户时，导入提交阶段自动开户，卡密码默认 `1111` |

关键口径确认：

- 需求1的开户弹窗放在人员档案页内，复用「账户与卡」模块的同一开户接口（`POST /api/card/accounts/open`）。
- 需求3中，Excel 填了「帐户类别」但没填「卡号」时，同样开户，只建立 `ST_Card` 账户，`ST_Person.Card_No` 保持导入带入的值（通常为空）。
- 为支持无卡号开户，后端 `open` 接口放宽了卡号必填校验（详见第三节）。

## 二、需求1：人员档案弹窗开户

前端三个项目的 `src/pages/card/PersonPage.tsx`：

- 操作列增加「开户」按钮（权限码 `card:accountOpen:open`，仅未注销且未开户的人员显示）。
- 弹窗字段：人员（只读）、帐户类别（必填，来自 `GET /api/card/accounts/open-options`）、卡号（选填）、卡密码（默认 `1111`）、主账户金额、黑名单确认。
- 提交调用 `openAccount`，`RequestNo` 用 `newRequestNo()` 保证幂等，成功后刷新列表与部门树。
- PsnMgrDemo 走浏览器内模拟适配器，无需后端。

## 三、需求2：「卡类」→「帐户类别」

- 三个前端与两个后端共 90 个源码文件，替换 343 处文案；「卡类型」（IC 卡 / ID 卡，字段 `ST_CardInfo.Card_Type`）保留不变。
- 涉及：开户/销户页表单标签、筛选下拉、表格列、错误提示、菜单描述、报表标题、资金业务注释等。
- 数据库字段名 `Type_No`、`Type_Name`、`Card_Type` 均未改动，CS 端可继续读写。

## 四、需求3：导入自动开户

### 4.1 后端（两版同步）

文件：

- NetCore：`Controllers/Card/CardImportsController.cs`、`Services/CardSupport.cs`
- Net：`Controllers/Card/BsImportsController.cs`、`Services/BsCardSupport.cs`

改动点：

1. 模板表头 `TemplateHeader` 增加「帐户类别」列（位于「卡号」之后），模板示例行同步补列。
2. `CardImportRowData` 增加 `AccountType` 字段，`ToRowData` 解析该列。
3. 预演 `ValidateRow`：填了类别时校验 `ST_CardType` 存在且 `Is_Del=0`，否则报错误码 `40010`（列名为「帐户类别」）。
4. 预演返回增加 `autoOpenCount`，前端展示「将自动开户」统计。
5. 提交 `ExecuteCommit`：人员落库后，若 `AccountType` 非空且该人员未开户，调用 `AutoOpenAccount`。
6. `AutoOpenAccount`（新增私有方法）在导入事务内：
   - 已开户则跳过，保证幂等；
   - 写 `ST_Card`（密码 `1111` 经 `CardCrypto.EncryptPassword` 加密；有效期取该类别 `Validity`，默认 365 天；押金/卡费取 `ST_CardInfo` 全局参数；余额 0）；
   - 卡号非空时写 `ST_Person.Card_No`/`C_PSD`，卡号为空则只更新 `update_time`；
   - 写 `ST_SupplyFund` 0 元开户流水、`BS_CardExt`、`BS_CardLog`（`Source='IMPORT'`）。
7. 人员导出补齐「帐户类别」列（取 `ST_Card.Type_No`），避免表头与数据列数不一致。

### 4.2 后端 open 接口放宽卡号校验

文件：

- NetCore：`Controllers/Card/CardAccountsController.cs`
- Net：`Controllers/Card/BsAccountsController.cs`

- 卡号长度校验由「1 至 12 位」改为「不超过 12 位」，允许不填卡号建立虚拟账户。
- 卡号占用/禁用/黑名单校验仅在填了卡号时执行；空卡号不参与这些校验。
- 事务内卡号占用校验与 `ST_Person.Card_No`/`C_PSD` 回写仅在填了卡号时执行，空卡号只更新 `update_time`。

### 4.3 前端

- `src/pages/card/ImportPage.tsx`：模板列说明补充「帐户类别」及自动开户规则；预演统计增加「将自动开户」列。
- `src/types/card.ts`：`CardImportPreview` 增加 `autoOpenCount?: number`。

## 五、验证结果

- NetCore 后端：`dotnet build` 成功，0 错误。
- Net 后端：无法用 dotnet 直接编译（.NET Framework 项目），已做改动核对与括号配对检查。
- 三个前端：`tsc --noEmit` 全部通过。
- 全系统源码扫描：剩余「卡类」0 处（「卡类型」保留）。

## 六、后续建议

- 现场升级后，先用测试人员导入一份含「帐户类别」的 Excel，核对预演的「将自动开户」数量与提交后 `ST_Card` 记录。
- 账户类别编号需与 `ST_CardType.Type_No` 一致（1–3 位），已停用的类别会被预演拦截。
- 密码 `1111` 为硬编码默认值，如需按客户调整，可改为读取 `ST_CardInfo.Passwd_Value` 配置，两版后端同步修改。

---

## 七、追加变更（2026-12-03 第二轮）

### 7.1 新增「开卡」操作

背景：开户时卡号为空即未开卡（虚拟账户），需要让操作员能补办开卡、绑定实体卡号。

结论：新增专用开卡接口，只回写人员卡号，不动 `ST_Card` 余额/类别/流水（开户时已建立）；已开卡人员如需换卡仍走「换卡与补卡」。

**后端（两版同步）**

- 新增 `POST /api/card/accounts/{personId}/issue-card`，请求 DTO `CardIssueRequest`（`CardNo` 必填、`CardSn`、`Password`、`ConfirmBlacklist`、`Remark`、`RequestNo`）。
- 权限复用 `card:accountOpen:open`，不新增权限码（兼容 CS 数据库结构，无需改权限表）。
- 校验：卡号非空且≤12 位、人员存在且在册、已开户、`ST_Person.Card_No` 为空、卡号未占用/未禁用/非出纳卡/黑名单已确认、IC 卡才允许填卡序列号；`RequestNo` 幂等。
- 事务内 `UPDLOCK` 二次校验卡号与人员状态，`UPDATE ... WHERE Person_ID=@id AND RTRIM(ISNULL(Card_No,''))=''` 防并发重复开卡。
- 可选同步设置 `ST_Card.Card_Password`；写 `BS_CardExt`（`OpType='ISSUE'`）与 `BS_CardLog`（`Source='WEB'`）。
- 文件：NetCore `Controllers/Card/CardAccountsController.cs`、Net `Controllers/Card/BsAccountsController.cs`。

**前端（三前端同步）**

- 新增共用组件 `src/components/CardReader/IssueCardModal.tsx`：读卡/填卡号、卡序列号（IC）、帐户密码（默认 `1111`）、黑名单确认、备注；IC 卡先写卡并回读校验通过后才落库，ID 卡直接落库。
- service 新增 `issueCard(personId, data)`，类型 `CardIssuePayload`/`CardIssueResult`。
- 两处入口：
  - 「开户与销户」页「已开户账户」页签操作列——对卡号为空的人员显示「开卡」；
  - 人员档案页操作列——对已开户（`cardTypeNo` 非空）且未开卡（`cardNo` 为空）的人员显示「开卡」。
- PsnMgrDemo：adapter 增加 `/card/accounts/{id}/issue-card` 模拟处理，并修正「已开户」判据（以是否有 `typeNo` 为准，卡号为空的虚拟账户也列入），开户时回写人员档案的 `cardTypeNo`/`cardNo`，保证档案页按钮状态正确。

### 7.2 「卡密码」→「帐户密码」

- 三个前端与两个后端共 68 个源码文件，替换 256 处文案；数据库字段（如 `Card_Password`、`C_PSD`）与接口字段名（`Password`）不变。
- 全系统源码扫描：剩余「卡密码」0 处。

### 7.3 本轮验证

- NetCore 后端：`dotnet build` 成功，0 错误。
- Net 后端：无法用 dotnet 直接编译（.NET Framework 项目），已做改动核对与括号配对检查（花括号 229/229、圆括号 905/905）。
- 三个前端：`tsc --noEmit` 全部通过。
- 全系统源码扫描：剩余「卡类」「卡密码」均为 0 处。

---

## 八、追加变更（2026-12-04 第三轮）

### 8.1 IC 卡开户必须同时开卡

规则：`ST_CardInfo.Card_Type` 为 IC 卡时，开户金额写在卡片上，所以开户必须同时写卡（卡号必填）；ID 卡允许只建虚拟账户、事后再开卡。

**前端（三前端同步）**

- 新增统一开户组件 `src/components/CardReader/OpenAccountModal.tsx`，「开户与销户」与「人员档案」两处共用。
- IC 卡：卡号 `required`，表单上方提示「IC 卡开户：必须同时开卡（金额写在卡片上）」，提交时再兜底校验一次；写卡成功后落库。
- ID 卡：提示「可不开卡开户」，卡号留空即虚拟账户。
- 开卡弹窗（`IssueCardModal`）在 IC 卡开卡时先取账户详情，把库内主账户/小账户余额写入卡片，避免出现「库里有余额、卡内 0 元」的不一致。

**后端（两版同步）**

- `POST /api/card/accounts/open`：IC 卡且 `CardNo` 为空时返回 `40005`「账户信息登记的卡类型为 IC 卡，开户必须同时写入卡片（卡号不能为空）」。
- 人员导入自动开户：IC 卡且该行未填卡号时**不自动开户**（人员照常导入），后续用「开卡」补开；预演新增返回 `autoOpenNoCardCount`，前端在预演结果中以黄色提示行数。
- 文件：NetCore `Controllers/Card/CardAccountsController.cs`、`Controllers/Card/CardImportsController.cs`；Net `Controllers/Card/BsAccountsController.cs`、`Controllers/Card/BsImportsController.cs`。

### 8.2 人员档案开户窗体与「开户与销户」一致

- 「开户与销户」页与「人员档案」页的开户弹窗统一为 `OpenAccountModal`，同一套字段与流程：帐户类别、卡号（读卡/手输）、卡序列号、帐户密码、有效期、开户充值、小账户、备注、黑名单确认，以及 IC 卡先写卡后落库。
- 人员档案入口的差异仅有两处默认值：密码默认 `1111`、备注默认「人员档案开户」。
- 原人员档案的简化开户弹窗（只落库、无读卡/小账户/卡序列号）已移除，避免两套逻辑分叉。

### 8.3 凭证号一键生成

- 新增 `newVoucherNo()`（`pages/card/accountShared.tsx`）：`PZ + yyyyMMddHHmmss + 3 位随机数`。
- 销户弹窗「凭证号」输入框右侧新增 ⚡ 图标，点击即填入自动生成的凭证号，仍可手工覆盖。
- 三前端同步。

### 8.4 本轮验证

- NetCore 后端：`dotnet build`（输出到临时目录，避开正在运行的服务进程占用）成功，0 错误。
- Net 后端：.NET Framework 项目，无法用 dotnet 编译，已做改动核对与括号配对检查（`BsAccountsController` 229/229、909/909；`BsImportsController` 180/180、708/708）。
- 三个前端：`tsc --noEmit` 全部通过。

---

## 九、追加变更（2026-12-04 第四轮）：IC 卡未输卡序列号时写卡自动读取

### 9.1 规则

`ST_CardInfo.Card_Type` 为 IC 卡时，`ST_Person.Card_SN` 记录的是卡片物理序列号（CS 端写卡前会用 `Card_SN` 读卡复核，序列号不符即拒绝写卡）。因此卡序列号必须来自实物卡本身，不能靠人工记忆或抄错。

新规则：**IC 卡写卡时，卡序列号留空则自动从卡片读取并登记；手输值与卡片实际序列号不一致时，以卡片为准更正并提示。**

### 9.2 前端（三前端同步）

覆盖三个会「写卡」并且会登记 `Card_SN` 的入口：

| 入口 | 组件/页面 | 落库接口 |
| --- | --- | --- |
| 开户（含人员档案开户） | `components/CardReader/OpenAccountModal.tsx` | `POST /api/card/accounts/open` |
| 开卡 | `components/CardReader/IssueCardModal.tsx` | `POST /api/card/accounts/{id}/issue-card` |
| 换卡 / 补卡 | `pages/card/CardChangePage.tsx` | `POST /api/card/cards/{id}/change` |

实现要点：

- 写卡时 `writeCard()` 返回的 `uid` 即读到的卡片物理序列号（`transport.waitCard()` 的结果，与 CS `fnReadSN` 同一来源），无需额外再读一次卡。
- 序列号取值顺序：**卡片实际序列号 → 操作员手输值**；两者都有但不一致时按卡片更正，并 `message.warning` 提示「输入的卡序列号 X 与卡片实际序列号 Y 不一致，已按卡片实际序列号登记」。
- 操作员没填时 `message.info`「未填卡序列号，已从卡片读取 X 并登记」，并回填到表单字段，便于操作员核对。
- 落库时用解析后的值（`saveToDb(resolvedCardSn)`），保证 `ST_Person.Card_SN` 与实物卡一致。
- 写卡确认框（「请把新卡放到读卡器上」）增加「卡序列号」一行：已填显示手输值，未填显示蓝色提示「未填，写入时自动从卡片读取并登记」。
- 卡序列号输入框提示与占位文案同步调整：`留空则在写卡时自动从卡片读取并登记` / `留空则写卡时自动读取`。
- 开卡/开户成功提示中附带本次登记的卡序列号。

### 9.3 后端

无改动。卡序列号来自客户端读卡器，服务端无法读取实物卡；`open`、`issue-card`、`change` 三个接口原本就按传入的 `CardSn` 写入 `ST_Person.Card_SN`（非 IC 卡仍拒绝传值，返回 `40014`）。

### 9.4 演示环境

- `PsnMgrDemo`：`adapter.ts` 的开户、开卡模拟处理补记 `cardSn`（账户行与人员档案），演示时开户列表的「卡序列号」列能看到自动登记的值。

### 9.5 本轮验证

- 三个前端：`tsc --noEmit` 全部通过。
- 后端未改动。
