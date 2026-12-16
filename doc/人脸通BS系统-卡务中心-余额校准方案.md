# 人脸通 BS 系统 - 卡务中心 - 余额校准方案

> 版本：v1.0  
> 日期：2026-12-15  
> 适用菜单：卡务中心 → 资金业务 → 余额校准（菜单 ID `910307`）  
> 适用后端：`PsnMgrService(NetCore)` 与 `PsnMgrService(Net)` 两套  
> 适用前端：`PsnMgr`、`PsnMgr(DS)`、`PsnMgrDemo` 三套

---

## 1. 背景与问题

读卡对账时会出现如下提示：

> 卡内余额 ¥3145.00 与库内余额 ¥-7.00 不一致，请先核对再办理业务

排查结论：

1. 该提示来自前端 `ReadCardButton.compareWithServer`，只是 `message.warning`，本身不阻断业务。
2. 后端 `CardReaderSupport.Verify.canWrite` 原来并不检查卡库一致性，系统缺少修复手段。
3. CS 原系统中，`ST_Card.Card_Balance` 是最后一次交易后的**库内余额**，`ST_Card.IC_Balance` 是最后一次交易后的**卡片快照余额**。二者不一致时需要有受控的校准流程。
4. 库内为负时物理卡无法写负数，必须拆成“卡写 0 + 库内负值挂账 + 后续充值冲抵”。

因此新增独立的“余额校准”模块，提供现场选择基准、双人复核、挂账、审计留痕和平衡表自洽能力。

---

## 2. 目标与边界

### 2.1 目标

- 提供受控的卡库余额校准入口，替代人工改库或无痕写卡。
- 支持现场选择“以库为准”或“以卡为准”。
- 校准必须走“提交 → 复核 → 执行”三步，保留完整审计链。
- 库内为负时挂账，后续充值优先冲抵。
- 校准后系统平衡表 `st_pd_SysBalanceRep` 仍应平衡。
- 与 CS 数据库结构兼容：只增表、不删表、不改 CS 既有表结构。

### 2.2 不做的事

- 不重算历史流水来推导理论余额。
- 不修改 CS 平衡表存储过程。
- 不以 `ST_PersonAccount` 作为校准差额的落点（见第 6.4 节）。
- 不在读卡/查询类业务中拦截余额不一致，只在金额变更类业务中拦截库内负值。

---

## 3. 业务口径（用户拍板确认）

| 编号 | 口径 |
| --- | --- |
| 1 | 理论余额取 `ST_Card.Card_Balance`，即最后一次交易后的库内余额，不做流水重算。 |
| 2 | 库内为负时：物理卡写 `0`，库内负值保留，差额进入挂账表 `BS_BalanceArrears`。 |
| 3 | 所有校准必须双人复核：提交人 ≠ 复核人，无金额门槛。 |
| 4 | 后续补充：**Admin 有最高权限**，账号 `Admin` 或角色 `Administrators` 可同时作为提交人和复核人。 |
| 5 | 库内为负只在涉及金额变更（扣款/取款等）时拦截，充值等增加余额业务不拦截。 |
| 6 | 挂账单独建表，不混入既有 CS 流水表。 |
| 7 | 现场可选择基准：`CARD_BALANCE`（以库为准）/ `CARD_READ`（以卡为准）。 |
| 8 | 以卡为准时：库内对齐到卡内实读值、自动结清该人全部挂账、免写卡。 |
| 9 | 以卡为准导致 `Card_Balance` 变化时，补一笔带符号 `ST_TakeFund` 虚拟流水，使平衡表自洽。 |

---

## 4. 数据模型

脚本位置：两版 `App_Data/update.sql` 第 24 节，幂等，兼容 SQL Server 2008 R2。

### 4.1 校准单 `BS_BalanceAdjustOrder`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `ID_KEY` | BIGINT IDENTITY | 主键 |
| `Person_ID` | INT | 人员 ID |
| `Card_No` | VARCHAR(12) | 卡号 |
| `Basis` | VARCHAR(20) | 基准：`CARD_BALANCE` / `CARD_READ`，默认 `CARD_BALANCE` |
| `Card_Read` | MONEY | 提交时读卡实读值 |
| `Card_Balance` | MONEY | 提交时库内快照值 |
| `Write_Balance` | MONEY | 提交时计算出的写卡值 |
| `Arrears_Fund` | MONEY | 提交时计算出的挂账金额 |
| `Reason` | VARCHAR(100) | 校准原因 |
| `Status` | TINYINT | `0` 待审 / `1` 通过 / `2` 已执行 / `3` 驳回 |
| `Apply_User` / `Apply_Time` | VARCHAR(20) / DATETIME | 提交人与提交时间 |
| `Approve_User` / `Approve_Time` / `Approve_Remark` | - | 复核留痕 |
| `Execute_Time` | DATETIME | 执行时间 |
| `Exec_Log_ID` | BIGINT | 关联 `BS_FundLog.ID_KEY` |
| `Arrears_ID` | BIGINT | 关联挂账记录主键 |
| `Request_No` | VARCHAR(40) | 幂等号，唯一索引 `IX_BS_BAOrder_Request` |

### 4.2 挂账表 `BS_BalanceArrears`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `ID_KEY` | BIGINT IDENTITY | 主键 |
| `Person_ID` / `Card_No` | - | 人员与卡号 |
| `Arrears_Fund` | MONEY | 挂账本金 |
| `Settled_Fund` | MONEY | 已冲抵金额 |
| `Balance_Fund` | MONEY | 未结清余额 |
| `Status` | TINYINT | `0` 未结清 / `1` 已结清 |
| `Source_Balance` | MONEY | 产生挂账时的库内余额 |
| `Written_Balance` | MONEY | 实际写入卡内值（库内为负时为 `0`） |
| `Adjust_Log_ID` | BIGINT | 关联校准资金流水 |
| `Reason` / `Remark` | - | 原因与备注 |
| `Op_User` / `Op_Time` / `Client_IP` | - | 建账留痕 |
| `Settle_Time` | DATETIME | 结清时间 |

索引：`IX_BS_Arrears_Person (Person_ID, Status)`。

### 4.3 菜单与权限

- 菜单：`ST_MenuInfo` 新增 `910307`，`Form_Name='BS_CARD_BALADJ'`，前端路由 `/card/balance-adjust`。
- 权限码：`BS_RightCodeMap`
  - `card:adjust:view` — 查看/试算
  - `card:adjust:create` — 提交与执行
  - `card:adjust:approve` — 复核
- `ST_RightInfo` 权限位 `012`，`Administrators` 角色授权 `012`。
- 前端菜单是静态配置 `src/config/menu/card.tsx`，不是后端下发；三版均需在“资金业务”分组补菜单项。

---

## 5. 核心算法

所有金额计算由服务端 `Preview` 重算，前端提交的差额一律不信任。

### 5.1 Preview 三方取值

`BalanceArrearsBiz.Preview(db, personId, cardNo, cardRead, basis)`：

- 库内余额：`ST_Card.Card_Balance`
- 卡片快照：`ST_Card.IC_Balance`
- 卡内实读：读卡设备回传 `cardRead`
- 未结清挂账合计：`BS_BalanceArrears` 中 `Status=0` 的 `Balance_Fund` 求和

前置校验：

- 人员已注销 → 不允许校准
- 非 IC 卡 → 无卡内余额，无需校准
- 卡状态异常 → 不允许校准
- `basis=CARD_READ` 且 `cardRead <= 0` → 拒绝，防止把库清零

### 5.2 以库为准 `CARD_BALANCE`

- 理论基准：`ST_Card.Card_Balance`，库内值不动。
- 目标写卡值：
  - `Card_Balance >= 0` → 写 `Card_Balance`
  - `Card_Balance < 0` → 写 `0`
- 挂账：`Arrears_Fund = -Card_Balance`（库内为负时）
- 库内余额不变，因此平衡表不受影响。
- 仍需写卡并回读校验；`BS_FundLog` 记 `BALANCE_ADJUST`，`Amount=0`，前后余额均为库内值。

### 5.3 以卡为准 `CARD_READ`

- 目标值：`targetBalance = cardRead`
- 调整额：`adjustAmount = cardRead - Card_Balance`
- 执行动作（同一事务）：
  1. `UPDATE ST_Card SET Card_Balance = targetBalance, IC_Balance = targetBalance`
  2. 写 `BS_FundLog`：`OpType=BALANCE_ADJUST`、`Amount=adjustAmount`、`Before=原库内`、`After=targetBalance`
  3. 补 `ST_TakeFund` 虚拟流水（见 6.4）
  4. `SettleAll`：把该人全部未结清挂账置 `Status=1`，逐笔写 `ARREARS_SETTLE` 流水
  5. 写卡审计 `Success=true`，备注“以卡为准，免写卡”
- 前端隐藏写卡按钮，现场无需写卡。

### 5.4 挂账豁免与充值冲抵

- 豁免判断 `Exempt`：
  - `|cardRead + 未结清挂账 - Card_Balance| <= 0.01` 时，视为“已校准”，读卡对账与个人账户页不再告警。
- 充值冲抵 `SettleOnRecharge`：
  - 在充值事务内、`ST_Card` 更新后调用。
  - 按挂账 `ID_KEY` 顺序逐笔冲抵。
  - 写 `BS_FundLog`：`OpType=ARREARS_SETTLE`、`Amount=本次冲抵额`、`Ext1=挂账单 ID`。
- 负值拦截 `GuardNegative`：
  - 仅扣款类业务调用；`Card_Balance < 0` 时拒绝并提示先做余额校准。

---

## 6. 平衡表自洽设计

### 6.1 平衡表公式

`st_pd_SysBalanceRep` 的口径：

```text
@Money = (@SupplyFund + @SubsidyFund)
       - (@Fund + @CardBalance + @TakeFund + @BackFund + @TransferFund)
```

其中 `@CardBalance` 取 `ST_Card.Card_Balance`。

该存储过程**不读** `ST_PersonAccount`，也**不读** `BS_FundLog`。

### 6.2 为什么 `BS_FundLog` 不够

以卡为准改变了 `Card_Balance`，即公式中的 `@CardBalance` 项变化了 `adjustAmount`。这笔变化不会自动反映到其他项，平衡表会差 `adjustAmount`。`BS_FundLog` 是 BS 新增审计表，平衡表不读它，因此写调整流水不能让平衡表自动平。

### 6.3 为什么不用 `ST_PersonAccount`

`ST_PersonAccount` 不是 `st_pd_SysBalanceRep` 的数据源，写入它同样不能修复平衡表；同时会引入 CS 既有账户口径的副作用。因此不采用。

### 6.4 最终方案：带符号 `ST_TakeFund`

以卡为准时，在同一事务内补一笔虚拟取款流水：

```text
Take_Fund = 原库内 - 目标卡内 = -adjustAmount
```

- 卡内 > 库内：`Take_Fund` 为负，抵消卡余额增加。
- 卡内 < 库内：`Take_Fund` 为正，抵消卡余额减少。
- 仅当 `|takeAmount| > 0.009` 时写入。

留痕：

```text
ST_TakeFund.Remark = "余额校准补账(非取款) 库X->卡Y"
```

`ST_TakeFund.Remark` 为 `VARCHAR(50)`，代码用 `CardBiz.Cut(..., 50)` 截断；该表无 `Data_Type` 字段，只能靠 `Remark` 区分。代码注释明确说明这是虚拟流水，不是真实取现，供审计识别。

> 业务提醒：以卡为准等于承认卡内值是真钱。若卡内本身是脏数据（该扣未扣），此模式会固化错误，仍需人工把关。

---

## 7. 流程与状态机

```text
读卡试算 Preview
      ↓
提交校准单 Apply（Status=0）
      ↓
复核 Decision（通过 Status=1 / 驳回 Status=3）
      ↓
执行 Execute（事务内改库/改IC/挂账/写流水/写审计，Status=2）
```

状态语义：

| Status | 含义 |
| --- | --- |
| 0 | 待复核 |
| 1 | 已通过，待执行 |
| 2 | 已执行 |
| 3 | 已驳回 |

幂等：

- `Request_No` 唯一索引保证重复提交直接回放。
- 资金流水按 `OpType=BALANCE_ADJUST AND Request_No` 防重复执行。

---

## 8. 复核与权限

### 8.1 普通账号

- 提交人 ≠ 复核人。
- 无金额门槛，所有校准单都必须复核。

### 8.2 Admin 最高权限

Admin 判定：

```text
User_No = "Admin"（忽略大小写）
或 ST_UserInfo.Role_No = "Administrators"（忽略大小写）
```

行为：

- Admin 可复核自己提交的单。
- 接口回执增加 `adminSelfReview` 标记。
- `BS_FundLog.Ext1` 仍记提交人，`Ext2` 仍记复核人，即使两者相同也可追溯。

### 8.3 并发控制（2026-12-15 补充）

- 提交时：同一人员若已有 `Status IN (0,1)` 的校准单，拒绝新提交（`40920`）。
- 执行时：
  - 若存在 `ID_KEY` 更大且 `Status IN (0,1,2)` 的校准单，拒绝执行（`40922`，本单已过期）。
  - 若当前 `ST_Card.Card_Balance` 与单据快照 `Card_Balance` 相差超过 `0.01`，拒绝执行（`40923`，要求重新读卡提交）。

目的是防止“旧单快照覆盖新余额”。

---

## 9. 接口设计

路由前缀：`api/card/balance-adjust`

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/preview` | `card:adjust:view` | 按人员试算，可传 `cardRead`、`basis` |
| POST | `/preview` | `card:adjust:view` | 带读卡快照试算；服务端重算，不信任前端金额 |
| GET | `/arrears` | `card:adjust:view` | 挂账列表，可按 `personId`、`status` 过滤 |
| GET | `/orders` | `card:adjust:view` | 校准单列表，分页 |
| POST | `/orders` | `card:adjust:create` | 提交校准申请 |
| POST | `/orders/{id}/decision` | `card:adjust:approve` | 复核通过/驳回 |
| POST | `/orders/{id}/execute` | `card:adjust:create` | 执行校准（需在事务内） |

主要请求体：

```ts
// POST /preview
{ personId, cardNo?, cardRead?, basis? }

// POST /orders
{ personId, cardNo?, cardRead?, basis?, reason, requestNo? }

// POST /orders/{id}/decision
{ approved: boolean, approveRemark?: string }

// POST /orders/{id}/execute
{ cardWritten: boolean, writeCardNo?: string }
```

主要错误码：

| 码 | 含义 |
| --- | --- |
| `40301` | 缺少权限 |
| `40302` | 非 Admin 不能复核自己提交的单 |
| `40909` | 状态不允许操作 |
| `40910` | 未经复核不能执行 |
| `40920` | 该人员已有待处理校准单 |
| `40921` | 当前卡不能校准（含 `cardRead<=0` 不能以卡为准） |
| `40922` | 已有更新校准单，本单过期 |
| `40923` | 提交后库内余额已变化，需重新读卡提交 |

---

## 10. 前端实现

三套前端同步新增/修改：

- `src/services/balanceAdjust.ts`
  - `AdjustBasis = 'CARD_BALANCE' | 'CARD_READ'`
  - preview / apply 均传 `basis`
  - 类型含 `targetBalance` / `adjustAmount` / `settleArrears` / `requireWritten`
- `src/pages/card/BalanceAdjustPage.tsx`
  - 三页签：申请校准 / 校准单 / 挂账管理
  - `FundPersonAside` 选人，`ReadCardButton` 读卡
  - 基准单选：以库为准 / 以卡为准
  - 以卡为准时隐藏写卡按钮
  - 订单列表增加“基准”列
  - 根节点使用 `system-page system-page-single`，避免两列 Grid 把 Tabs 挤成竖条
- `src/config/menu/card.tsx`
  - 资金业务分组补 `['余额校准', '/card/balance-adjust', 'card:adjust:view']`
  - 页面计数 29 → 30
- `src/services/cardReaderApi.ts`
  - 增加 `arrearsFund` 字段与 `BALANCE_ADJUST` 场景
- `ReadCardButton`
  - 不一致时弹 Modal「去余额校准」
  - 挂账豁免时不告警
- `PsnMgrDemo/src/demo/adapter.ts`
  - mock 支持 `basis`、校准单、挂账、preview/execute
  - 复核人模拟为提交人自身，演示 Admin 自审

---

## 11. 审计留痕

| 场景 | 表/字段 | 说明 |
| --- | --- | --- |
| 校准调整流水 | `BS_FundLog` | `OpType=BALANCE_ADJUST`、`Amount=调整额`、`Ext1=提交人`、`Ext2=复核人` |
| 挂账建立 | `BS_BalanceArrears` | 记录 `Source_Balance`、`Written_Balance`、`Adjust_Log_ID` |
| 挂账结清 | `BS_FundLog` | `OpType=ARREARS_SETTLE`、`Ext1=挂账单 ID`、`Ext2=校准流水 ID` |
| 平衡补账 | `ST_TakeFund` | `Remark` 标注“余额校准补账(非取款)” |
| 写卡审计 | `CardReaderBiz.Audit` | `Scene=BALANCE_ADJUST`；以卡为准时 `Success=true` 并备注免写卡 |
| 校准单 | `BS_BalanceAdjustOrder` | 提交/复核/执行三段完整留痕 |

---

## 12. 部署与初始化

1. 在两版数据库中执行 `App_Data/update.sql` 第 24 节（脚本幂等）：
   - 建 `BS_BalanceAdjustOrder`
   - 建 `BS_BalanceArrears`
   - 建菜单 `910307`
   - 建权限码 `card:adjust:view/create/approve`
   - 给 `Administrators` 授权 `012`
2. 重新编译并**重启后端服务**，否则运行进程仍加载旧 DLL。
3. 非 `*` 权限账号需重新登录，刷新权限缓存。
4. 前端确认静态菜单已包含“余额校准”，否则页面路由可达但菜单不可见。

> 注意：`PsnMgrService.exe` 运行时会锁定自身 DLL，直接 `dotnet build` 到默认目录会报文件占用；需先停止进程，或输出到其他目录验证后再发布。

---

## 13. 代码文件清单

### 13.1 后端（两套）

**NetCore**

- `Controllers/Card/CardBalanceAdjustController.cs`
- `Services/BalanceArrearsSupport.cs`
- `App_Data/update.sql`（第 24 节）

**Net Framework**

- `Controllers/Card/BsBalanceAdjustController.cs`
- `Services/BalanceArrearsSupport.cs`
- `App_Data/update.sql`（第 24 节）
- `PsnMgr.csproj`（新增两个 `Compile Include`）

### 13.2 前端（三套）

- `PsnMgr`
- `PsnMgr(DS)`
- `PsnMgrDemo`

每套涉及：

- `src/services/balanceAdjust.ts`
- `src/pages/card/BalanceAdjustPage.tsx`
- `src/config/menu/card.tsx`
- `src/services/cardReaderApi.ts`
- `src/components/CardReader/ReadCardButton.tsx`
- Demo 额外：`src/demo/adapter.ts`

---

## 14. 验证记录

- NetCore 后端：独立输出目录编译，`0 错误`；默认目录曾因运行进程锁定 exe 失败，非代码问题。
- Net Framework 后端：本机无法实际编译（缺 targets / MSBuild 被环境策略限制），已做逐项静态核对；与 NetCore 版关键逻辑保持一致。
- 三套前端：`tsc --noEmit` 全通过。
- 两版 `update.sql` 第 24 节一致。
- 三版共享 service/page 文件 md5 一致。
- 数据库实测（2026-12-15 17:29）：菜单 `910307`、校准单、挂账表均已生效。

---

## 15. 问题复盘：两张校准单执行后卡库仍不平

### 15.1 现象

人员孙福旺（`Person_ID=7110`）存在两张校准单，均显示已执行，但卡内仍是 `3145`、库内仍是 `-7`。

### 15.2 数据证据

| 项 | 值 |
| --- | --- |
| 校准单 1 / 2 | `Basis=CARD_READ`、`Card_Read=3145`、`Card_Balance=-7`、`Status=2` |
| `BS_FundLog` | 两条 `BALANCE_ADJUST`，备注却是“以库为准”，`Amount=0`，前后余额均 `-7` |
| `ST_TakeFund` | 无记录 |
| `ST_Card` | `Card_Balance=-7`、`IC_Balance=3145` |
| `BS_BalanceArrears` | 两条 `Arrears_Fund=0` 的无效挂账 |

### 15.3 根因

NetCore 版 `CardBalanceAdjustController.Execute` 查询校准单的 SQL **漏了 `Basis AS basis`**，导致 `order.basis` 为 `null`，代码回退到默认 `CARD_BALANCE` 分支。

后果：

- 库内 `-7` 没有更新为 `3145`
- 只把 `IC_Balance` 写成单据里的 `Write_Balance=3145`
- 没有写 `ST_TakeFund`
- 生成两条 0 元挂账

### 15.4 修复

- 执行单查询补 `Basis AS basis`。
- 增加并发控制（见 8.3），防止旧单覆盖新余额。
- 修复 `writeBalance` 可空告警。
- 两端同步，SQL 注释与三端前端注释同步。

### 15.5 事后处理

重启后端后，对该人员重新读卡，新建一张“以卡为准”校准单并执行。预期：

- `ST_Card.Card_Balance` 由 `-7` → `3145`
- `ST_TakeFund` 写入 `Take_Fund = -3152`
- 两条 0 元挂账被 `SettleAll` 自动结清

历史错误流水与 0 元挂账未自动删除，如需清理应另行确认。

---

## 16. 风险与注意事项

1. **以卡为准是高风险操作**：它承认卡内值为真钱。若卡内是脏数据，会固化错误；必须人工确认卡内值可信。
2. **Admin 自审是例外权限**：仅 Admin 账号/角色放行，普通账号仍严格双人复核。
3. **不要并发存在多张校准单**：旧单快照会覆盖新余额；已通过提交/执行两道校验控制。
4. **库内负值只在扣款时拦截**：充值不能拦截，否则挂账永远无法冲抵。
5. **平衡表补账靠 `Remark` 区分**：`ST_TakeFund` 无业务类型字段，审计查询需按备注识别。
6. **前端菜单是静态配置**：只加路由不加菜单，用户看不到入口；只加菜单不加权限码，非管理员看不到或点不动。
7. **服务必须重启**：源码改完但不重启，运行行为仍是旧逻辑。

---

## 17. 附：关键判定表达式

```text
理论余额        = ST_Card.Card_Balance
挂账豁免        = |cardRead + 未结清挂账 - Card_Balance| <= 0.01
以卡调整额      = cardRead - Card_Balance
Take_Fund       = Card_Balance - cardRead = -adjustAmount
Admin           = User_No='Admin' OR Role_No='Administrators'
新单冲突        = 同 Person_ID 且 Status IN (0,1)
旧单过期        = 同 Person_ID 且 ID_KEY > 当前单 且 Status IN (0,1,2)
快照过期        = |当前 Card_Balance - 单据 Card_Balance| > 0.01
```

---

## 18. 界面余额展示口径（2026-12-15 追加）

### 18.1 规则

- 资金交易类页面（充值、取款、小金额转账）：
  - **IC 卡**：读卡成功后，界面显示的“主账户余额”“本次可取款额 / 可转账额”“取款后 / 转账后余额”“小账户余额 / 还可转入”等一律取**卡片实读值**。
  - **ID 卡**：从数据库取。
  - 未读卡、手工输入卡号或按人员查询时，回退到数据库值。
  - 报表不在本规则范围内，仍按数据库/流水展示。
- 写卡目标余额按界面展示口径计算，即“卡片实读余额 ± 本次金额”。
- 提交给服务端的 `BeforeBalance` **仍传库内 `Card_Balance`**，保持服务端“界面余额与服务端一致，避免按过期余额记账”的校验有效；界面展示口径与记账校验口径分离。

### 18.2 实现要点

- 三端 `fundShared.tsx` 新增：
  - `FundDisplayAmounts`
  - `fundDisplayAmounts(context, scannedCard)`
- `FundBalanceCards` 增加可选 `amounts`，展示来源为卡片时标注“卡片实读”。
- 三个页面新增 `scannedCard` 状态：
  - `onScanCard` 保存读卡结果；
  - 手工查询 / 刷新 / 切换人员 / 重置时清空，回退数据库口径；
  - 交易成功后**不丢弃卡片口径**：把读卡快照的主账户/小账户更新为本轮写卡后的新余额，界面继续显示卡片侧余额；
  - `loadContext()` 只负责拉取账户上下文，**不再清空**读卡快照，避免刚读卡就被数据库值覆盖。
- 涉及页面：
  - `RechargePage.tsx`
  - `WithdrawPage.tsx`
  - `TransferPage.tsx`

### 18.3 不一致弹窗范围

- “卡内与库内余额不一致，请先核对再办理业务”弹窗**只在余额校准页显示**。
- `ReadCardButton` 增加 `checkBalanceMismatch` 属性，默认 `false`；`FundPersonAside` 透传；仅 `BalanceAdjustPage` 传 `true`。
- 其他资金业务页读卡不再被该弹窗打断；卡库不一致统一在余额校准模块处理。

### 18.4 读卡快照清理时机（2026-12-15 修正复盘）

- 问题：首版在 `loadContext()` 成功回调里调用了 `setScannedCard(null)`。读卡流程是「先保存卡片快照 → 再 loadContext」，导致快照立刻被清掉，界面又显示数据库余额，表现为充值 / 取款 / 小金额转账“显示都不对”。
- 修正后清理时机：
  - **不清空**：`onScanCard` → `setScannedCard(card)` → `loadContext({ cardNo })`；账户上下文加载完成保留卡片快照。
  - **清空**：手工输入卡号读取、刷新、切换人员、清空按钮。
  - **更新保留**：交易提交成功后把快照的主账户/小账户更新为写卡后的新余额，界面继续按卡片口径显示，不回落库内余额。
- 验证：三端 `tsc --noEmit` 全通过；三端页面文件 md5 一致。

---

## 19. IC 卡交易落库口径（2026-12-16 追加）

### 19.1 字段语义（与 CS 4.2.1 一致）

- `ST_Card.Card_Balance`：最后一次交易后的**库内**主账户余额，仍是资金权威余额。
- `ST_Card.IC_Balance`：最后一次交易后的**卡片**主账户余额快照。
  - 充值：`IC_Balance = 充值前卡片余额 + 净额`
  - 取款：`IC_Balance = 取款前卡片余额 - 取款额`（取全部为 0）
  - 小账户转账：`IC_Balance = 转账前卡片余额 - 转账额`
- 交易流水 `Card_Balance`：记**交易前**余额；IC 卡取卡片实读值，ID 卡或未读卡回退库内余额。
  - `ST_SupplyFund.Card_Balance` = 充值前卡片余额
  - `ST_TakeFund.Card_Balance` = 取款前卡片余额（取全部同样记取款前卡片余额）
  - `ST_TransferAccount.Card_Balance` = 转账前卡片余额；充值同时转小账户的那条 = 充值前卡片余额 + 本次充值额
- `BS_FundLog.Before_Balance / After_Balance` 仍记录**库内**口径，资金审计、平衡表不受影响；`st_pd_SysBalanceRep` 只按金额汇总，不读取流水余额字段。

### 19.2 接口与字段

- 充值 / 取款 / 转账请求体新增 `CardBalance`：
  - IC 卡读卡成功：前端传 `scannedCard.mainBalance`；
  - ID 卡或未读卡：不传，服务端回退库内 `before`。
- 服务端仍用库内 `before` 完成：`ST_Card.Card_Balance` 增减、`BeforeBalance` 过期余额校验、负值/下限拦截、挂账冲抵。
- 另增卡片侧额度校验：IC 卡取款 `amount <= cardBefore - minBalance`，转账 `amount <= cardBefore`，防止写卡目标为负。
- 成功响应新增 `cardBeforeBalance`、`cardAfterBalance`，前端凭证与读卡快照优先使用该值展示卡片口径余额。

### 19.3 涉及文件

- 后端（两端）：`CardRechargesController.cs` / `BsRechargesController.cs`、`CardWithdrawsController.cs` / `BsWithdrawsController.cs`、`CardTransfersController.cs` / `BsTransfersController.cs`
- 后端个人流水标签：`CardPersonalController.cs` / `BsPersonalController.cs` 中充值、取款、转账余额标签由“操作后余额”修正为“操作前余额”（消费仍为操作后余额）
- 前端（三端）：`src/types/cardFund.ts`、`RechargePage.tsx`、`WithdrawPage.tsx`、`TransferPage.tsx`

### 19.4 验证

- NetCore 后端独立目录编译：0 错误（仅既有 CA1416 平台告警）。
- 三端 `npx tsc --noEmit`：全部通过。
- 三端对应页面与类型文件 md5 一致。
