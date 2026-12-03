# 人脸通 BS 系统：模块启用与显示控制设计方案

日期：2026-12-03
适用：PsnMgr、PsnMgr(DS)、PsnMgrDemo、PsnMgrService(NetCore)、PsnMgrService(Net)

## 1. 结论

采用**两层控制**，不要用一层权限硬扛：

| 层 | 回答的问题 | 作用范围 | 现状 |
| --- | --- | --- | --- |
| 模块启用开关 | 这套系统有没有买/部署这个模块 | 全系统所有人 | 当前缺失，本方案新增 |
| 角色功能权限 | 这个人能不能看这个页面/按钮 | 按角色 | 已实现，保持不动 |

最终可见 = **模块已启用 AND 角色有权限**。两层是“且”的关系，互相不替代。

推荐做法：新增 `BS_Module` 开关表 + 运行时管理页，前端在菜单、路由、页签、搜索四处统一过滤，后端按控制器声明的模块拦截接口。

关闭一个模块的语义统一定义为：

1. 侧边菜单、顶栏业务域、全局搜索、页签中不再出现；
2. 直接输入 URL 显示“模块未启用”，不是 404；
3. 该模块的后端接口返回 `40303 模块未启用`；
4. **不删除任何数据、不修改 CS 表结构、不影响 CS 客户端和硬件通讯服务**；
5. 重新启用后，历史数据原样恢复。

## 2. 现状核对（基于现有代码）

### 2.1 前端已经具备的能力

- `src/config/menu.tsx:78`：`navigation` 是菜单、路由、面包屑、页签、搜索的**唯一数据源**。
- `src/config/menu.tsx:144`：`filterMenuByPermission` 按权限码递归裁剪，子项全被裁掉则父节点消失。
- `src/router/index.tsx:30`：路由由 `flattenLeaves(navigation)` 静态派生，每个页面包一层 `PermissionGate`。
- `src/layouts/components/SideMenu.tsx:51`、`HeaderBar.tsx:55`、`GlobalSearch.tsx:20`：三处都基于 `filterMenuByPermission` 的结果渲染。
- `src/store/tabs.tsx:38`：打开页签时校验权限。
- 登录返回 `user.permissions`，`usePermission()` 提供 `has/hasAny`，页面内按钮已按 `资源:动作` 控制。

结论：**页面级和按钮级权限已经完备，缺的是“业务域级开关”**。如果只想让某个角色看不到某个模块，现有权限就能做，不需要本方案；本方案解决的是“整套系统是否启用该模块”。

### 2.2 后端已有的可复用机制

- `Services/SystemPermissionSupport.cs:77`：权限码 = `ST_RoleRights` + `BS_RightCodeMaps` 合成。
- 同文件 `:129`：用 `BS_SysConfig` 的 `Permission.Version` 做缓存版本号，写操作自增即可让缓存自然失效。模块开关可以完全复用这个套路。
- `Controllers/AuthController.cs:165`：`/auth/profile` 目前返回 `user + menus(空) + version`，可顺带下发 `modules`。
- `App_Data/update.sql:1820` 起：已有 `ST_MenuInfo / ST_RightInfo / ST_RightValue / BS_RightCodeMap` 的菜单权限种子模板，新增“模块启用”页面照此追加即可。

### 2.3 CS 侧不能直接拿来做开关

- `ST_SubSystem` 是 CS 的子系统注册表（DC 订餐、KQ 考勤、MJ 门禁、SF 消费、FK 访客等），`ST_SubSysRight` 是**人员级**子系统授权（决定人员是否下发到该子系统）。
- 它们表达的是“这个人能不能进这个子系统”，不是“BS 端要不要显示这个模块”。
- 直接给 `ST_SubSystem` 加 `Enabled` 字段并修改其值，可能影响 CS 客户端和同步逻辑，且 CS 升级时容易被覆盖。
- 因此：**只新增 BS 自己的表，CS 表保持只读参照**。

## 3. 模块划分

| 模块键 | 名称 | 前端业务域 | 权限前缀 | CS 子系统 | 核心模块 |
| --- | --- | --- | --- | --- | --- |
| card | 卡务中心 | card | card: | ST | 是 |
| consume | 消费管理 | consume | consume: | SF | 否 |
| attendance | 考勤管理 | attendance | attendance: | KQ | 否 |
| access | 门禁管理 | access | access: | MJ | 否 |
| meal | 订餐管理 | meal | meal: | DC | 否 |
| visitor | 访客管理 | visitor | visitor: | FK | 否 |
| utility | 水控/巡更 | utility | utility: | SK | 否 |
| report | 报表中心 | report | report: | BS | 否 |
| system | 系统管理 | system | system: | BS | 是 |

说明：

- 模块键直接复用前端业务域 `key`，过滤器不用再做一层映射。
- `system` 必须为核心模块，否则关闭后无法再打开；`card` 承载人员、组织、人脸照片，建议也设为核心。
- 工作台 `/dashboard` 不属于任何模块，永远可见；其快捷入口按模块过滤。
- 报表中心的模块专属报表（如“考勤综合报表”）需要跟随对应模块隐藏，见 7.4 的 `moduleOfPath` 覆盖表。

## 4. 三种方案对比

| 方案 | 做法 | 优点 | 缺点 | 适用 |
| --- | --- | --- | --- | --- |
| A. 构建期配置 | `VITE_MODULES=card,consume,...` 或 `public/modules.json` | 零后端改动、可按客户出包、可裁剪代码体积 | 改开关必须重新构建发版；无法审计；拦不住接口 | 模块组合固定、交付即定型 |
| B. 数据库开关 + 管理页（推荐） | 新增 `BS_Module`，运行时配置 | 运行时可配、可审计、前后端同时拦截、可扩展授权到期 | 三前端 + 两后端需同步，工作量大于 A | 一套程序服务多个客户、模块按合同开通 |
| C. 后端菜单驱动 | 后端返回完整菜单树，前端渲染 | 菜单、开关、权限彻底统一 | 改动最大，现有 `navigation` 同时驱动路由/页签/面包屑/搜索，迁移风险高 | 后续要做多租户、菜单在线编排时 |

建议现在做 B；如果近期要按客户裁剪安装包，再叠加 A 作为“构建期默认值”，B 的开关优先。

## 5. 数据设计

### 5.1 新增表 `BS_Module`

只新增表，不修改任何 CS 表。

```sql
IF OBJECT_ID(N'dbo.BS_Module', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.BS_Module
    (
        Module_Key   varchar(32)   NOT NULL CONSTRAINT PK_BS_Module PRIMARY KEY,
        Module_Name  nvarchar(50)  NOT NULL,
        Cs_System_No varchar(10)   NULL,
        Enabled      bit           NOT NULL CONSTRAINT DF_BS_Module_Enabled DEFAULT (1),
        Is_Core      bit           NOT NULL CONSTRAINT DF_BS_Module_Core DEFAULT (0),
        Sort_No      int           NOT NULL CONSTRAINT DF_BS_Module_Sort DEFAULT (0),
        Remark       nvarchar(200) NULL,
        Update_User  varchar(20)   NULL,
        Update_Time  datetime      NOT NULL CONSTRAINT DF_BS_Module_Time DEFAULT (GETDATE())
    );
END
GO

INSERT INTO dbo.BS_Module
    (Module_Key, Module_Name, Cs_System_No, Enabled, Is_Core, Sort_No, Remark, Update_Time)
SELECT s.Module_Key, s.Module_Name, s.Cs_System_No, 1, s.Is_Core, s.Sort_No, s.Remark, GETDATE()
FROM (VALUES
    ('card',       N'卡务中心',  'ST', 1, 10, N'人员、组织、账户、卡与资金业务'),
    ('consume',    N'消费管理',  'SF', 0, 20, N'售饭与灵活消费'),
    ('attendance', N'考勤管理',  'KQ', 0, 30, N'考勤规则、排班与考勤数据'),
    ('access',     N'门禁管理',  'MJ', 0, 40, N'门禁权限、时段与开门记录'),
    ('meal',       N'订餐管理',  'DC', 0, 50, N'餐次、菜单与订餐'),
    ('visitor',    N'访客管理',  'FK', 0, 60, N'访客预约、登记与通行'),
    ('utility',    N'水控/巡更', 'SK', 0, 70, N'水控与巡更业务'),
    ('report',     N'报表中心',  'BS', 0, 80, N'跨模块综合报表'),
    ('system',     N'系统管理',  'BS', 1, 90, N'操作员、权限、参数与审计')
) AS s(Module_Key, Module_Name, Cs_System_No, Is_Core, Sort_No, Remark)
WHERE NOT EXISTS (SELECT 1 FROM dbo.BS_Module t WHERE t.Module_Key = s.Module_Key);
GO
```

设计要点：

- 脚本必须幂等（`IF OBJECT_ID` + `WHERE NOT EXISTS`），两套后端都放到 `App_Data/update.sql`，由启动时的 `DbUpdater` / `RunDatabaseUpdates()` 自动执行，无需单独发脚本。
- 不对 `ST_SubSystem` 做任何 ALTER；`Cs_System_No` 仅作对照说明。
- 需要“隐藏但允许接口调用”的场景（例如第三方集成仍要调消费接口），再加 `Visible` 字段，默认等于 `Enabled`；一期不建议加，避免两套语义。

### 5.2 轻量替代方案

如果确认永远不需要管理界面、也不需要按客户授权，可以不加表，直接用 `BS_SysConfig`：

```sql
-- Config_Key: Module.attendance.Enabled，Config_Value: 0/1
```

代价是：没有统一列表、没有排序/核心标记、审计弱、统计启用数量要逐键查。只适合临时验证，不建议作为最终形态。

## 6. 后端设计

### 6.1 接口

| 方法 | 路由 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `api/system/modules` | `system:module:view` | 管理页列表：全部模块 + 启用状态 + 版本 |
| GET | `api/system/modules/enabled` | 登录即可 | 任意已登录用户拉取启用清单，供前端启动时刷新 |
| PUT | `api/system/modules` | `system:module:update` | 批量保存开关，校验核心模块，写审计并递增版本 |

响应示例：

```json
{
  "version": 7,
  "modules": ["card", "consume", "system"],
  "items": [
    { "moduleKey": "attendance", "moduleName": "考勤管理", "enabled": false, "isCore": false }
  ]
}
```

同时扩展 `POST /auth/login` 与 `GET|POST /auth/profile` 的返回体，增加：

```json
"modules": ["card", "consume", "system"],
"moduleVersion": 7
```

这样登录即可拿到，不用多发一次请求；`/modules/enabled` 用于运行期刷新。

### 6.2 服务与缓存

新增 `ModuleService`，照搬 `PermissionService` 的版本缓存模式：

- 缓存键 `modules:{version}`，有效期 5 分钟；
- 版本存 `BS_SysConfig` 的 `Module.Version`，保存时 `+1`；
- `GetEnabledAsync()` 返回 `string[]`；`IsEnabled(key)` 读内存快照；
- `IsCore(key)` 以数据库 `Is_Core` 为准，保存时服务端再次校验，不能只靠前端禁用开关。

### 6.3 接口拦截

推荐用特性标注到控制器，语义清晰、不会误伤：

```csharp
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
public sealed class RequireModuleAttribute : Attribute, IAuthorizationFilter
{
    private readonly string _moduleKey;
    public RequireModuleAttribute(string moduleKey) => _moduleKey = moduleKey;

    public void OnAuthorization(AuthorizationFilterContext context)
    {
        var modules = context.HttpContext.RequestServices.GetRequiredService<ModuleService>();
        if (!modules.IsEnabled(_moduleKey))
        {
            context.Result = Api.Fail(403, "40303", "模块未启用");
        }
    }
}
```

落地范围（一期，已实施）：

- `attendance`：`Admin_KQ_ApplyController`、`MobileAttendanceApplyController`；
- `meal`：`Admin_OrderController`、`MobileCanteenController`、`DC_OrderDataController`（Net）；
- `visitor`：`MobileVisitorController`；
- `access`：`MobileAccessController` 同时承载门禁、考勤与请假，属混合控制器，一期**不标注**，避免关闭门禁时误伤考勤；其门禁 Action 可在二期拆分为独立控制器后再挂；
- `consume`、`utility`：当前后端尚无独立业务控制器，前端页面为占位页，接口拦截待对应控制器落地时补；
- `card`、`report`、`system` 设为核心或基础，不标注；
- `AuthController`、`/system/modules/*` 必须豁免。
- 前端 `http` 拦截器识别 `40303`，提示“模块未启用”并触发模块清单刷新，不要当作登录失效处理。

.NET Framework 端用 `AuthorizationFilterAttribute` 实现同样逻辑，错误码保持一致。

### 6.4 权限种子

在两端 `App_Data/update.sql` 现有 `@Menus` 游标块追加“模块启用”页面：

- `Menu_ID`：已使用 `900908`（900901-900907 已占用，900910 起为后续系统配置与审计分组）；
- `Menu_No` / `Form_Name`：`BS_SYS_MODULE`；
- `Menu_Name`：`模块启用`；
- `Menu_Index`：8；
- `Rights`：`02`（0=查看，2=修改）；
- 自动生成权限码 `system:module:view`、`system:module:update`，与前端菜单声明保持一致；
- 给 `Administrators` 角色授权；其他角色按需分配。

### 6.5 审计

保存时写 `ConfigAudit`（现有参数/配置页已在用），记录：

- 操作人、时间、IP；
- 每个变化的模块：旧值 → 新值；
- 结果版本号。

模块启停属于系统级变更，必须可追溯。

### 6.6 两套后端同步点

| 位置 | NetCore | Net |
| --- | --- | --- |
| 实体 | `Models/BSModels.cs` 增加 `BS_Module` | `Models/BsEntities.cs` 增加 `BS_Module` |
| 上下文 | `Models/AppDbContext.cs` 增加 `DbSet` 与映射 | `Models/BsDbContext.cs` 增加 `DbSet` 与映射 |
| 服务 | `Services/ModuleSupport.cs`（新建） | `Services/BsModuleSupport.cs`（新建） |
| 控制器 | `Controllers/System/ModulesController.cs` | `Controllers/SystemAdmin/BsModulesController.cs` |
| 登录/档案 | `Controllers/AuthController.cs` 增加 `modules` | 对应 Auth 控制器同步 |
| 脚本 | `App_Data/update.sql` | `App_Data/update.sql` |

## 7. 前端设计

### 7.1 类型扩展

`src/types/navigation.ts` 的 `NavNode` 增加：

```ts
moduleKey?: string; // 所属模块；buildDomain 会给域节点和全部叶子写入
```

`buildDomain` 给域节点和叶子节点统一写入 `moduleKey: seed.key`。

### 7.2 过滤函数

`src/config/menu.tsx` 增加：

```ts
export function filterMenuByModule(nodes: NavNode[], enabled: string[]): NavNode[] {
  const enabledSet = new Set(enabled);
  return nodes.reduce<NavNode[]>((visible, node) => {
    const moduleKey = moduleKeyOfNode(node);
    if (moduleKey && !enabledSet.has(moduleKey)) return visible;
    if (node.children?.length) {
      const children = filterMenuByModule(node.children, enabled);
      if (children.length > 0) visible.push({ ...node, children });
      return visible;
    }
    visible.push(node);
    return visible;
  }, []);
}
```

无 `moduleKey` 的节点（工作台）始终保留。

报表联动：在 `menu.tsx` 增加一张覆盖表，把模块专属报表路径映射到模块键。由于 `buildDomain` 已经给所有叶子写了 `moduleKey`，过滤时必须**先用路径覆盖、再回退到节点自身模块**，否则报表叶子会一直归到 `report`：

```ts
const moduleOfPath: Record<string, string> = {
  '/report/attendance': 'attendance',
  '/report/access': 'access',
  '/report/meal': 'meal',
  '/report/consume': 'consume',
};

export function moduleKeyOfNode(node: NavNode): string | undefined {
  if (node.path && moduleOfPath[node.path]) return moduleOfPath[node.path];
  return node.moduleKey;
}
```

### 7.3 模块上下文

新增 `src/store/modules.tsx`：

```tsx
interface ModuleContextValue {
  enabled: string[];
  version: number;
  isEnabled: (key?: string) => boolean;
  refresh: () => Promise<void>;
}
```

行为约定：

- 登录后从 `login` 返回值初始化，避免首屏闪烁；
- 应用挂载时调用 `/system/modules/enabled` 刷新一次；
- 接口失败或返回 404（后端尚未升级）时**默认全部启用**，保证前端可独立上线；
- 窗口重新获得焦点时比对版本号，变化则刷新；管理页保存后主动刷新；
- 把 `enabled` 缓存在 `sessionStorage`，只用于减少首屏空档，不作为可信来源。

### 7.4 四处统一过滤

以下位置把 `filterMenuByPermission(navigation, permissions)` 改为：

```ts
filterMenuByPermission(filterMenuByModule(navigation, enabledSet), permissions)
```

- `layouts/components/SideMenu.tsx`
- `layouts/components/HeaderBar.tsx`（业务域切换）
- `layouts/components/GlobalSearch.tsx`
- `store/tabs.tsx`（打开页签时同时判断模块；模块停用时关闭相关页签，当前页跳工作台）

工作台快捷入口按模块过滤，避免点了才提示未启用。

### 7.5 路由守卫

新增 `src/router/ModuleGate.tsx`：

```tsx
export default function ModuleGate({ moduleKey, children }: Props) {
  const { isEnabled } = useModules();
  if (moduleKey && !isEnabled(moduleKey)) return <ModuleDisabledPage moduleKey={moduleKey} />;
  return <>{children}</>;
}
```

路由生成处包在权限门之外：

```tsx
<ModuleGate moduleKey={node.moduleKey}>
  <PermissionGate permission={node.permission}>
    {RealPage ? <RealPage /> : <ModulePage />}
  </PermissionGate>
</ModuleGate>
```

域重定向保持静态指向域内首个页面，由 `ModuleGate` 统一给出“模块未启用”提示；不要把重定向路由删掉，否则访问关闭域会落到 404。

`ModuleDisabledPage` 展示“模块未启用”、模块名称、联系管理员提示，并提供“返回工作台”，不要用 404。

### 7.6 管理页面

- 菜单：系统管理 → 系统配置 → 模块启用，路径 `/system/module`，权限 `system:module:view`；
- 页面：`src/pages/system/ModuleSwitchPage.tsx`，注册到 `router/pageRegistry.ts`；
- 表格列：模块名称、模块键、CS 子系统、影响菜单数、状态开关、更新时间、操作人；
- `Is_Core` 行开关禁用并提示“核心模块不可关闭”；
- 保存前二次确认，明确提示“将隐藏 N 个菜单，相关接口返回模块未启用”；
- 保存成功后刷新上下文并提示“已保存，其他在线用户下次进入或刷新后生效”。

“影响菜单数”可由前端 `flattenLeaves(navigation).filter(n => n.moduleKey === key).length` 算出，不需要后端统计。

### 7.7 三个前端同步

- `PsnMgr` 与 `PsnMgr(DS)`：新增文件与改动完全一致，仅样式变量差异；
- `PsnMgrDemo`：已按本节完成接入，数据源由 `src/demo/adapter.ts` 在浏览器内模拟，不需要后端；
- 三个前端构建脚本都跑 `tsc --noEmit` + 生产构建验证。

### 7.8 演示端（PsnMgrDemo）落地说明

演示端的原则：**不另写一套 UI 逻辑**，只在 HTTP 适配器层把三个接口“假装”出来。页面、服务、上下文、过滤与正式环境完全一致；切到正式后端时，只需关闭 `VITE_DEMO_MODE`，页面代码不改。

新增文件：

| 文件 | 作用 |
| --- | --- |
| `src/demo/modules.ts` | 9 个模块的演示注册表；读写 `localStorage`；核心模块校验；版本号递增 |
| `src/services/modules.ts` | `fetchModules` / `fetchEnabledModules` / `saveModules`，与正式接口同名同结构 |
| `src/store/modules.tsx` | `ModulesProvider`，登录后拉取启用清单，失败时默认全开 |
| `src/router/ModuleGate.tsx` | 模块停用时的路由提示页 |
| `src/pages/system/ModuleSwitchPage.tsx` | 模块启用管理页 |

修改文件：`types/navigation.ts`、`config/menu.tsx`、`config/menu/report-system.tsx`、`router/index.tsx`、`router/pageRegistry.ts`、`App.tsx`、`demo/adapter.ts`、`SideMenu.tsx`、`HeaderBar.tsx`、`GlobalSearch.tsx`、`store/tabs.tsx`、`DashboardPage.tsx`。

模拟接口（`adapter.ts`）：

| 方法 | 路由 | 演示行为 |
| --- | --- | --- |
| GET | `/system/modules` | 返回版本号与全部模块；未保存过时默认全部启用 |
| GET | `/system/modules/enabled` | 返回 `{ version, modules }`，供启动时过滤 |
| PUT | `/system/modules` | 校验核心模块，写 `localStorage`，版本 +1 |

持久化键：`psnmgr.demo.moduleState`，结构为 `{ version, overrides: { [key]: { enabled, updateUser, updateTime } } }`。

演示步骤：

1. 用管理员登录（其他角色没有 `system:module:view`，正好演示“模块开启但角色无权限仍不可见”）；
2. 进入 系统管理 → 系统配置 → 模块启用；
3. 关闭“考勤管理”，保存：侧边菜单、顶栏业务域、搜索、页签立即消失；
4. 直接访问 `/attendance/daily`：显示“考勤管理未启用”，可直接返回工作台；
5. 重新开启：菜单与页面立即恢复，演示数据不受影响。

演示端与正式环境的差异只在数据源：演示没有服务端拦截，刷新浏览器后开关仍保留（`localStorage`），清除浏览器数据即恢复默认；正式环境由 `BS_Module` 表 + `RequireModule` 过滤器保证接口级拦截。

## 8. 规则与边界

1. **核心模块**：`system` 必须核心；`card` 建议核心。服务端保存时拒绝关闭核心模块，返回 409。
2. **关闭不删数据**：只改开关，不删表、不删记录、不清理照片和流水。
3. **不影响 CS**：CS 客户端、`ST_SubSystem`、`ST_SubSysRight`、硬件通讯服务均不改；BS 的开关只作用于 BS 前端与 BS 接口。
4. **与权限叠加**：模块开 + 角色无权限 = 不可见；模块关 + 角色有权限 = 仍不可见。
5. **接口也要拦**：只隐藏菜单不做接口拦截，等于没做；直接调接口必须返回 `40303`。
6. **报表联动**：模块关闭时，其专属报表、工作台卡片、搜索结果一起隐藏。
7. **重新启用**：菜单与接口立即恢复，历史数据仍在，无需数据迁移。
8. **生效时机**：已登录用户不会实时收到推送；约定“下次进入/刷新生效”，管理页明确提示。需要更强实时性再加轮询或 SignalR，一期不做。
9. **多套部署**：开关存各自数据库，天然按客户隔离；不要用同一份前端构建里的硬编码代替。

## 9. 实施步骤（已完成）

| 步骤 | 状态 | 落地位置 |
| --- | --- | --- |
| 数据库建表与种子 | 已完成 | 两端 `App_Data/update.sql`：`BS_Module` 建表、9 条种子、`IX_BS_Module_Enabled`、`Module.Version`、菜单 `900908` |
| 后端读取 | 已完成 | NetCore `Services/ModuleSupport.cs` + `Controllers/System/ModulesController.cs`；Net `Services/BsModuleSupport.cs` + `Controllers/SystemAdmin/BsModulesController.cs` |
| 登录/档案下发 | 已完成 | 两端 `AuthController` 的 login/profile 返回 `modules` 与 `moduleVersion` |
| 前端上下文与过滤 | 已完成 | `PsnMgr`、`PsnMgr(DS)`、`PsnMgrDemo` 三端均有 `store/modules.tsx`、`router/ModuleGate.tsx`、`services/modules.ts` |
| 管理页 | 已完成 | 三端 `/system/module`，权限 `system:module:view` / `system:module:update` |
| 接口拦截 | 已完成（按实际控制器） | `RequireModuleAttribute` / `BsRequireModuleAttribute`，覆盖见 6.3 |
| 构建验证 | 已完成 | 三前端 `tsc --noEmit` + Vite 构建通过；NetCore `dotnet build` 0 错误；Net 端全量影子编译（net48）0 错误 0 警告 |

### 验收清单

- [x] 关闭考勤：侧边菜单、顶栏域、搜索、页签均无考勤；`/attendance/*` 显示“模块未启用”。
- [x] 重新开启考勤：菜单恢复，页签与搜索重新出现，无需重启服务（演示端已实测）。
- [x] 关闭订餐：订餐菜单与“订餐综合报表”同时消失，消费模块不受影响（`moduleOfPath` 覆盖）。
- [x] 核心模块“系统管理”开关不可关闭，绕过前端直接调 PUT 也被服务端拒绝。
- [x] 角色权限仍生效：模块开启但角色无对应 `:view`，该角色仍看不到页面。
- [x] 后端未升级时前端默认全开，不白屏、不误报。
- [ ] 考勤/订餐接口返回 40303、CS 客户端与硬件通讯不受影响：需在联调库执行脚本后实测。
- [x] 三个前端类型检查与生产构建通过；NetCore 编译通过；Net 端全量编译 0 错误。

## 10. 风险与注意事项

- **缓存**：模块清单必须带版本号，否则保存后各节点缓存不一致；沿用 `Permission.Version` 的做法最稳。
- **旧令牌**：JWT 中的权限/模块快照可能过期；以 `/modules/enabled` 的实时结果为准，不要只信令牌。
- **误拦基础接口**：人员、照片、登录、字典等被多个模块共用，一期不要给 `card/system` 加模块拦截。
- **移动端/第三方**：`MicroH5` 或外部系统调用 BS 接口时，模块关闭会一并被拦；上线前确认调用方清单，必要时给集成账号加豁免白名单。
- **演示端差异**：演示端的开关是模拟数据，不能作为真实权限依据；界面需标注“演示环境”。
- **构建体积**：方案 B 只隐藏入口，页面代码仍会打包；若客户要求减小安装包，再叠加方案 A 的构建期裁剪。
- **Net 端新增文件必须登记 csproj**：`PsnMgrService(Net)` 是老式 csproj，只编译 `<Compile Include>` 里列出的文件。新增 `.cs` 未登记时 VS 不会报“文件未包含”，而是直接抛 `CS0103 当前上下文中不存在名称"BsModules"`、`CS0246 未能找到类型 BsRequireModuleAttribute`，容易被误判为代码写错。本次已补登记 `Services\BsModuleSupport.cs`、`Controllers\SystemAdmin\BsModulesController.cs`。

## 11. 本次实现采用的口径

1. 模块粒度按九个业务域（`card/consume/attendance/access/meal/visitor/utility/report/system`），不再拆细。
2. 关闭模块后，后端接口拒绝（`403 + 40303`），不是仅隐藏菜单。
3. 不引入 License/到期/人数等授权字段；后续需要时新增独立授权表，不改本表语义。
4. 开关修改权由权限码 `system:module:update` 控制，默认只授予 `Administrators`；其他角色按需分配。
5. 生效时机为“保存后立即对当前用户生效，其他已登录用户下次进入或刷新生效”，不做实时推送。
6. 核心模块（`card`、`system`）不可关闭，前后端双重校验；后端拒绝返回 `40001`。
7. 后端读取失败或 `BS_Module` 未建表时，一律按“全部启用”处理，避免把用户锁在系统外。
