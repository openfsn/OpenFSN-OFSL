// @aiep ofsl-runtime-authorization-system-development-plan#feature/policy-runtime
#include "ofsn_runtime.h"
#include "ofsn_authority_state.hpp"
#include "cpp/c_api/ofsn_filesystem_io.h"
#include <array>
#include <cstdio>
#include <cstdlib>
#include <limits>
#include <string>
#include <stdexcept>
#if !defined(__EMSCRIPTEN__)
#include <thread>
#include <atomic>
#endif
extern "C" void ofsn_log_set_sink(void (*)(int32_t,const char*,uint64_t,void*),void*);
using namespace ofsl::runtime;
using namespace ofsl::runtime::policy;
namespace {
using Token = std::array<uint8_t,32>;
const std::string epoch = "11111111-1111-1111-1111-111111111111";
const std::string manager = "22222222-2222-2222-2222-222222222222";
const std::string groupId = "33333333-3333-3333-3333-333333333333";
const std::string bindingId = "44444444-4444-4444-4444-444444444444";
const std::string denyId = "55555555-5555-5555-5555-555555555555";
const std::string candidateId = "66666666-6666-6666-6666-666666666666";
const std::string uri = "datafile://root/a";
void check(bool valid,const char* label) {
  if (!valid) { std::fprintf(stderr,"断言失败：%s\n",label); std::exit(1); }
}
void status(ofsn_status_t actual,ofsn_status_t expected,const char* label) {
  if (actual != expected) { std::fprintf(stderr,"断言失败：%s，预期%d，实际%d\n",label,expected,actual); std::exit(1); }
}
std::string principal(bool session = true,std::string subject = "subject") {
  const auto now = wallMs();
  return "{\"issuer\":\"issuer\",\"audience\":\"audience\",\"applicationId\":\"app\",\"subjectId\":" + quote(subject)
      + ",\"tenantId\":null," + (session ? "\"sessionId\":\"session\",\"authenticatedAtMs\":" + quote(std::to_string(now-100))
        + ",\"validUntilMs\":" + quote(std::to_string(now+3500000)) : "\"session\":{\"mode\":\"exact\",\"sessionId\":\"session\"}") + '}';
}
std::string bindingJSON(std::string idValue = bindingId,std::string effect = "allow",std::string path = uri,
    std::string kind = "subtree",uint64_t revision = 1) {
  return "{\"id\":" + quote(idValue) + ",\"revision\":" + quote(std::to_string(revision)) + ",\"principal\":" + principal(false)
      + ",\"groupId\":" + quote(groupId) + ",\"resource\":{\"kind\":\"filesystem\",\"resourceDomain\":\"filesystem\",\"rootId\":\"root\",\"uri\":"
      + quote(path) + ",\"scopeKind\":" + quote(kind) + "},\"effect\":" + quote(effect) + ",\"validUntilMs\":"
      + quote(effect == "deny" ? "0" : std::to_string(wallMs()+3500000)) + '}';
}
std::string snapshot(uint64_t revision,std::string bindings,std::string actions = "[\"filesystem.read\"]",uint64_t groupRevision = 1) {
  return "{\"schemaVersion\":\"1\",\"targetId\":\"target\",\"policyEpoch\":" + quote(epoch) + ",\"revision\":" + quote(std::to_string(revision))
      + ",\"catalog\":{\"schemaVersion\":\"1\",\"compatibilityId\":\"fixture-catalog\"},\"groups\":[{\"id\":" + quote(groupId)
      + ",\"revision\":" + quote(std::to_string(groupRevision)) + ",\"displayName\":\"测试组\",\"description\":\"\",\"actions\":" + actions
      + "}],\"bindings\":[" + bindings + "],\"retiredIds\":{\"groups\":[],\"bindings\":[]}}";
}
std::string publication(uint64_t previous,uint64_t sequence,std::string next) {
  return "{\"schemaVersion\":\"1\",\"targetId\":\"target\",\"policyEpoch\":" + quote(epoch) + ",\"managerEpoch\":" + quote(manager)
      + ",\"candidateId\":" + quote(candidateId) + ",\"operationId\":" + quote(manager+':'+std::to_string(sequence))
      + ",\"operationSequence\":" + quote(std::to_string(sequence)) + ",\"expectedRevision\":" + quote(std::to_string(previous))
      + ",\"snapshot\":" + next + '}';
}
struct Fixture {
  Token authority{},owner{};
  std::shared_ptr<AuthorityState> state;
  explicit Fixture(std::string rootUri = "datafile://root") {
    // 功能夹具只初始化同一原Registry，不证明任何生产宿主/Provider。
    state = std::make_shared<AuthorityState>(); state->managed = std::make_shared<ManagedState>();
    auto& m = *state->managed; m.targetId = "target"; m.runtimeDomainId = "fixture-domain";
    m.policyEpoch = epoch; m.managerEpoch = manager; m.compatibilityId = "fixture-catalog"; m.trustedTime = true;
    m.limits.policyPublicationsPerSecond = 10; m.limits.policyPublicationBurst = 4;
    m.definitions.emplace("filesystem.read",Definition{"filesystem_io","",false,true});
    m.definitions.emplace("filesystem.stat",Definition{"filesystem_meta","",false,true});
    m.definitions.emplace("filesystem.list",Definition{"filesystem_meta","",false,true});
    m.definitions.emplace("filesystem.close",Definition{"filesystem_io","",false,true});
    m.definitions.emplace("filesystem.watch",Definition{"filesystem_watch","",false,true});
    m.definitions.emplace("filesystem.write",Definition{"filesystem_io","",false,true});
    m.definitions.emplace("filesystem.move",Definition{"filesystem_io","",false,true});
    m.definitions.emplace("filesystem.copy",Definition{"filesystem_io","",false,true});
    m.definitions.emplace("filesystem.cross_scheme_move",Definition{"filesystem_io","",false,true});
    m.definitions.emplace("filesystem.mkdir",Definition{"filesystem_io","",false,true});
    m.definitions.emplace("filesystem.chmod",Definition{"filesystem_meta","",false,true});
    m.definitions.emplace("filesystem.link",Definition{"filesystem_io","",false,true});
    m.definitions.emplace("filesystem.metadata",Definition{"filesystem_meta","",false,true});
    m.definitions.emplace("filesystem.grant_valid",Definition{"filesystem_io","runtime.filesystem.grant_current.v1",true});
    m.definitions.emplace("filesystem.delete",Definition{"filesystem_io","",false,false});
    m.definitions.emplace("crypto.read",Definition{"crypto","",false,true});
    m.roots.push_back(FileSelector{"filesystem","root",std::move(rootUri),true});
    auto initial = std::make_shared<Snapshot>(); initial->targetId = m.targetId; initial->policyEpoch = epoch;
    initial->revision = 1; initial->compatibilityId = m.compatibilityId; m.snapshot = initial;
    { std::lock_guard lock(authorityRegistry().mutex); auto& registry = authorityRegistry();
      state->instance = registry.nextIdentity++; status(freshToken(&state->token),OFSN_OK,"夹具token");
      registry.tokens.emplace(state->token,ActiveToken{TokenKind::Authority,state,{},{},{}});
      uint64_t n = 0; publishToken(state->token,authority.data(),&n);
    }
    const auto input = "{\"schemaVersion\":\"1\",\"principal\":" + principal() + ",\"resourceDomain\":\"filesystem\",\"maximumContexts\":\"4\"}";
    uint64_t n = 0;
    status(ofsn_resource_owner_create_managed_v1(authority.data(),32,reinterpret_cast<const uint8_t*>(input.data()),input.size(),owner.data(),32,&n),OFSN_OK,"合法managed owner");
  }
  ~Fixture() { status(ofsn_host_authority_shutdown_v1(authority.data(),32),OFSN_OK,"夹具关闭"); }
  ofsn_status_t publish(std::string value,std::string* result = nullptr,uint64_t capacity = 4096) {
    std::array<uint8_t,4096> bytes{}; bytes.fill(0xa5); uint64_t length = 777;
    const auto before = state->managed->snapshot;
    const auto s = ofsn_policy_publish_v1(authority.data(),32,reinterpret_cast<const uint8_t*>(value.data()),value.size(),bytes.data(),capacity,&length);
    if (s != OFSN_OK) {
      check(state->managed->snapshot == before,"失败不得发布snapshot"); check(bytes[0] == 0xa5,"失败不得改输出");
      if (s != OFSN_ERR_BUFFER_TOO_SMALL) check(length == 777,"非短buffer不得改length");
    } else if (result) result->assign(reinterpret_cast<const char*>(bytes.data()),static_cast<size_t>(length));
    return s;
  }
  ofsn_status_t issue(Token* out,std::string path = uri,std::string scopes = "[\"filesystem.read\"]",uint64_t expiry = 1,int32_t kind = OFSN_GRANT_SCOPE_EXACT) {
    if (expiry == 1) expiry = wallMs()+300000;
    out->fill(0xa5); uint64_t length = 777,generation = 777;
    const auto s = ofsn_grant_issue_v1(authority.data(),32,owner.data(),32,path.data(),path.size(),kind,
        reinterpret_cast<const uint8_t*>(scopes.data()),scopes.size(),expiry,out->data(),32,&length,&generation);
    if (s != OFSN_OK) check((*out)[0] == 0xa5 && length == 777 && generation == 777,"拒绝签发零输出");
    return s;
  }
};
struct AuditCapture {
  Fixture* fixture;
  std::vector<std::string> records;
  bool throwing = false;
};
void auditSink(int32_t,const char* text,uint64_t length,void* raw) {
  auto& capture = *static_cast<AuditCapture*>(raw);
  if (capture.throwing) throw std::runtime_error("测试sink故障");
  std::array<uint8_t,4096> bytes{}; uint64_t size = 0;
  status(ofsn_policy_query_v1(capture.fixture->authority.data(),32,bytes.data(),bytes.size(),&size),OFSN_OK,"sink锁外重入原query");
  capture.records.emplace_back(text,static_cast<size_t>(length));
}
void auditVectors() {
  ofsn_log_set_sink(nullptr,nullptr);
  Fixture f;
  status(f.publish(publication(1,1,snapshot(2,bindingJSON()))),OFSN_OK,"audit发布");
  Token grant{}; status(f.issue(&grant),OFSN_OK,"audit签发");
  ofsn_context_t* context = nullptr;
  status(ofsn_verified_context_bind_v1(f.authority.data(),32,f.owner.data(),32,grant.data(),32,1,&context),OFSN_OK,"audit绑定");
  { std::lock_guard lock(authorityRegistry().mutex);
    f.state->managed->limits.auditSlotsPerAuthority = 5;
    f.state->managed->auditRecords.resize(5);
  }
  unsigned effects = 0;
  auto commit = [&]() {
    OperationTicket ticket;
    status(beginOperation(f.owner.data(),32,context,uri,"filesystem.read",&ticket),OFSN_OK,"audit ticket");
    return ticket.commit([](void* raw) -> ofsn_status_t { ++*static_cast<unsigned*>(raw); return OFSN_OK; },&effects);
  };
  status(commit(),OFSN_OK,"无sink仍保留成功结果");
  status(commit(),OFSN_ERR_RESOURCE_EXHAUSTED,"必达槽满先拒副作用");
  check(effects == 1,"满槽拒绝零副作用");
  check(f.state->managed->auditUsed == 5,"无sink保留全部记录");
  AuditCapture capture{&f,{},true};
  ofsn_log_set_sink(auditSink,&capture);
  std::array<uint8_t,4096> bytes{}; uint64_t size = 0;
  status(ofsn_policy_query_v1(f.authority.data(),32,bytes.data(),bytes.size(),&size),OFSN_OK,"日志故障不改query结果");
  check(f.state->managed->auditUsed == 5,"throw保留原队首");
  capture.throwing = false;
  status(ofsn_policy_query_v1(f.authority.data(),32,bytes.data(),bytes.size(),&size),OFSN_OK,"query推进锁外drain");
  check(f.state->managed->auditUsed == 0 && capture.records.size() == 5,"同步确认后回收所有槽");
  uint64_t sequence = 0;
  for (const auto& record : capture.records) {
    const auto value = parse(reinterpret_cast<const uint8_t*>(record.data()),record.size(),1024,16,65536);
    check(value.at("sequence").number() == ++sequence,"重入无重复且保持队列顺序");
    value.at("subjectAlias"); value.at("runtimeDomainAlias"); value.at("resourceDomainAlias");
    value.at("policyRevision"); value.at("bindingRevision"); value.at("action"); value.at("resourceAlias");
    value.at("result"); value.at("reason");
    check(record.find(uri) == std::string::npos && record.find("subject\"") == std::string::npos,"不输出私有URI或主体原文");
  }
  const auto& committedRecord = capture.records.back();
  const auto committed = parse(reinterpret_cast<const uint8_t*>(committedRecord.data()),committedRecord.size(),1024,16,65536);
  check(committed.at("subjectAlias").number() != 0 && committed.at("runtimeDomainAlias").number() == f.state->instance
      && committed.at("resourceDomainAlias").number() == 1 && committed.at("policyRevision").number() == 2
      && committed.at("bindingRevision").number() == 1 && committed.at("resourceAlias").number() != 0
      && committed.at("action").string() == "filesystem.read","审计关联实际主体、域、版本、动作及资源别名");
  capture.throwing = true;
  status(commit(),OFSN_OK,"已成功I/O的sink故障不改结果");
  check(effects == 2 && f.state->managed->auditUsed == 1,"成功副作用和待送审计分别保留");
  capture.throwing = false;
  status(ofsn_policy_query_v1(f.authority.data(),32,bytes.data(),bytes.size(),&size),OFSN_OK,"重试drain");
  status(commit(),OFSN_OK,"回收后继续正常提交");
  check(effects == 3 && f.state->managed->auditUsed == 0,"drain无永久耗尽");
  OperationTicket failed;
  status(beginOperation(f.owner.data(),32,context,uri,"filesystem.read",&failed),OFSN_OK,"失败操作ticket");
  status(failed.commit([](void*) -> ofsn_status_t { return OFSN_ERR_INTERNAL; },nullptr),OFSN_ERR_INTERNAL,"Provider失败按原结果返回");
  const auto& rejected = capture.records.back();
  check(rejected.find("\"result\":\"rejected\"") != std::string::npos
      && rejected.find("\"bindingRevision\":\"1\"") != std::string::npos,"记录真实操作结果与所用binding版本");
  { std::lock_guard lock(authorityRegistry().mutex);
    f.state->managed->auditSequence = (std::numeric_limits<uint64_t>::max)();
  }
  status(commit(),OFSN_ERR_RESOURCE_EXHAUSTED,"审计序号耗尽不能回绕");
  check(effects == 3,"序号耗尽零敏感副作用");
  ofsn_log_set_sink(nullptr,nullptr);
  status(ofsn_verified_context_destroy_v1(f.owner.data(),32,&context),OFSN_OK,"audit cleanup");
  uint64_t revokedGeneration = 0;
  status(ofsn_grant_revoke_v1(f.authority.data(),32,grant.data(),32,1,&revokedGeneration),OFSN_OK,"审计耗尽仍允许终态撤权");
  check(revokedGeneration == 2,"审计耗尽不阻断原grant终态");
}
void evaluationVectors() {
  {
    Fixture application("appfile://root");
    status(application.publish(publication(1,1,snapshot(2,bindingJSON(bindingId,"allow","appfile://root"),
        "[\"filesystem.chmod\",\"filesystem.close\",\"filesystem.copy\",\"filesystem.cross_scheme_move\",\"filesystem.link\",\"filesystem.list\",\"filesystem.metadata\",\"filesystem.mkdir\",\"filesystem.move\",\"filesystem.read\",\"filesystem.stat\",\"filesystem.watch\",\"filesystem.write\"]"))),
        OFSN_OK,"发布策略不提升appfile能力上限");
    Token permission{};
    const auto before = liveGrants(*application.state);
    for (const char* mutatingAction : {"filesystem.write", "filesystem.move", "filesystem.copy",
        "filesystem.cross_scheme_move", "filesystem.mkdir", "filesystem.chmod",
        "filesystem.link"}) {
      const std::string scopeJson = std::string("[\"") + mutatingAction + "\"]";
      status(application.issue(&permission,"appfile://root/a",scopeJson),
          OFSN_ERR_PERMISSION_DENIED,"appfile不得签发变更型write grant");
    }
    status(application.issue(&permission,"appfile://root/a","[\"filesystem.read\",\"filesystem.write\"]"),
        OFSN_ERR_PERMISSION_DENIED,"混合scope不得绕过appfile只读上限");
    check(liveGrants(*application.state) == before,"appfile拒绝不得发布grant");
    for (const char* readOnlyAction : {"filesystem.read", "filesystem.stat", "filesystem.list",
        "filesystem.close", "filesystem.watch", "filesystem.metadata"}) {
      const std::string scopeJson = std::string("[\"") + readOnlyAction + "\"]";
      status(application.issue(&permission,"appfile://root/a",scopeJson),
          OFSN_OK,"appfile合法只读grant保留");
    }
    // 同步验证：managedAction=true 的 filesystem.delete 在 appfile 下亦被拦截。
    Fixture deleteApp("appfile://root");
    {
      std::lock_guard lock(authorityRegistry().mutex);
      deleteApp.state->managed->definitions.at("filesystem.delete").managedAction = true;
    }
    status(deleteApp.publish(publication(1,1,snapshot(2,bindingJSON(bindingId,"allow","appfile://root"),
        "[\"filesystem.delete\"]"))), OFSN_OK, "发布delete测试策略");
    status(deleteApp.issue(&permission,"appfile://root/a","[\"filesystem.delete\"]"),
        OFSN_ERR_PERMISSION_DENIED,"appfile不得签发filesystem.delete grant");
  }
  Fixture f; const auto allow = bindingJSON();
  status(f.publish(publication(1,1,snapshot(2,allow))),OFSN_OK,"发布allow");
  Token permission{}; status(f.issue(&permission,uri,"[\"filesystem.read\"]",1,OFSN_GRANT_SCOPE_SUBTREE),OFSN_OK,"完整subtree allow");
  ofsn_context_t* context = nullptr;
  status(ofsn_verified_context_bind_v1(f.authority.data(),32,f.owner.data(),32,permission.data(),32,1,&context),OFSN_OK,"managed Context");
  status(ofsn_context_check_authorization_route_v1(context,OFSN_AUTHORIZATION_ROUTE_MANAGED_R1),OFSN_OK,"managed route");
  status(ofsn_context_check_authorization_route_v1(context,OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL),OFSN_ERR_PERMISSION_DENIED,"拒绝legacy route");
  int32_t satisfied = 777;
  status(ofsn_context_verify_condition_v1(context,"filesystem.grant_valid",22,&satisfied),OFSN_OK,"真实同状态condition");
  check(satisfied == 1,"condition仅成功1");
  satisfied = 777;
  status(ofsn_context_verify_condition_v1(context,"filesystem.read",15,&satisfied),OFSN_ERR_INVALID_ARG,"action不是condition");
  check(satisfied == 777,"condition拒绝保持输出");
  status(f.issue(&permission,uri,"[\"filesystem.grant_valid\"]"),OFSN_ERR_INVALID_ARG,"verification不能签发");
  status(f.issue(&permission,uri,"[]"),OFSN_ERR_INVALID_ARG,"空scope拒绝");
  status(f.issue(&permission,uri,"[\"filesystem.read\",\"filesystem.read\"]"),OFSN_ERR_INVALID_ARG,"重复scope拒绝");
  status(f.issue(&permission,uri,"[\"filesystem.read\"]",0),OFSN_ERR_INVALID_ARG,"managed expiry0拒绝");
  status(f.issue(&permission,uri,"[\"filesystem.read\"]",wallMs()+3600001),OFSN_ERR_PERMISSION_DENIED,"超有限会话拒绝");
  status(f.issue(&permission,"datafile://root/ab"),OFSN_ERR_PERMISSION_DENIED,"路径段边界");
  status(f.issue(&permission,uri,"[\"filesystem.write\"]"),OFSN_ERR_PERMISSION_DENIED,"动作不能借read allow");
  const auto deny = bindingJSON(denyId,"deny",uri+"/private");
  status(f.publish(publication(2,2,snapshot(3,allow+','+deny))),OFSN_OK,"发布deny孔洞");
  status(ofsn_context_check_authorization_route_v1(context,2),OFSN_ERR_PERMISSION_DENIED,"deny失活旧Context");
  status(f.issue(&permission,uri,"[\"filesystem.read\"]",1,OFSN_GRANT_SCOPE_SUBTREE),OFSN_ERR_PERMISSION_DENIED,"宽subtree包含deny孔洞整体拒绝");
  status(f.issue(&permission,uri+"/public"),OFSN_OK,"无相交exact允许");
}
void publicationVectors() {
  Fixture f; const auto allow = bindingJSON(); const auto first = publication(1,1,snapshot(2,allow));
  status(f.publish(first,nullptr,1),OFSN_ERR_BUFFER_TOO_SMALL,"短buffer不发布");
  check(f.state->managed->highWater == 0,"probe不消费operation");
  std::string original,replayed;
  status(f.publish(first,&original),OFSN_OK,"首次发布");
  status(f.publish(first,&replayed),OFSN_OK,"同ID同内容去重"); check(original == replayed,"去重原结果字节相等");
  status(f.publish(publication(1,1,snapshot(2,allow,"[\"filesystem.write\"]"))),OFSN_ERR_INVALID_ARG,"同ID异内容");
  status(f.publish(publication(1,2,snapshot(2,allow))),OFSN_ERR_BUSY,"expectedRevision CAS拒绝");
  const auto unknown = publication(2,2,snapshot(3,allow,"[\"filesystem.grant_valid\"]",2));
  status(f.publish(unknown),OFSN_ERR_INVALID_ARG,"verification不能入组");
  Token permission{}; status(f.issue(&permission),OFSN_OK,"来源grant");
  ofsn_context_t* context = nullptr;
  status(ofsn_verified_context_bind_v1(f.authority.data(),32,f.owner.data(),32,permission.data(),32,1,&context),OFSN_OK,"来源Context");
  status(f.publish(publication(2,2,snapshot(3,allow,"[\"filesystem.read\",\"filesystem.write\"]",2))),OFSN_OK,"组安全revision变化");
  status(ofsn_context_check_authorization_route_v1(context,2),OFSN_ERR_PERMISSION_DENIED,"来源失活不以替代allow续权");
  status(f.publish(first),OFSN_ERR_BUSY,"低high-water且不在缓存拒绝");
  std::array<uint8_t,4096> bytes{}; uint64_t length = 777;
  status(ofsn_policy_query_v1(f.authority.data(),32,nullptr,0,&length),OFSN_ERR_BUFFER_TOO_SMALL,"query probe");
  status(ofsn_policy_query_v1(f.authority.data(),32,bytes.data(),bytes.size(),&length),OFSN_OK,"query实际revision");
  const std::string query(reinterpret_cast<const char*>(bytes.data()),static_cast<size_t>(length));
  check(query.find("\"revision\":\"3\"") != std::string::npos && query.back() == '\n',"query只报告当前版本且LF");
  uint64_t oldLength = 777; Token old{};
  status(ofsn_resource_owner_create_v1(f.authority.data(),32,"subject",7,"filesystem",10,4,old.data(),32,&oldLength),OFSN_ERR_PERMISSION_DENIED,"managed禁止旧owner入口");
}
void catalogAndBudgetVectors() {
  Fixture f;
  status(f.publish(publication(1,1,snapshot(2,bindingJSON(),"[\"filesystem.delete\"]"))),OFSN_ERR_INVALID_ARG,"仅legacy动作不能发布");
  status(f.publish(publication(1,1,snapshot(2,bindingJSON(),"[\"crypto.read\"]"))),OFSN_ERR_INVALID_ARG,"跨域空投影不能绑定FileSelector");
  status(f.publish(publication(1,1,snapshot(2,bindingJSON()))),OFSN_OK,"预算策略");
  Token grant{}; status(f.issue(&grant),OFSN_OK,"预算grant");
  ofsn_context_t* context = nullptr;
  status(ofsn_verified_context_bind_v1(f.authority.data(),32,f.owner.data(),32,grant.data(),32,1,&context),OFSN_OK,"预算Context");
  OperationTicket operation;
  status(beginOperation(f.owner.data(),32,context,uri,"filesystem.read",&operation),OFSN_OK,"预算ticket");
  f.state->managed->limits.managedBytesPerRuntime = 16 * 1024 * 1024;
  WorkingMemoryLease excessive;
  status(operation.reserveWorkingBytes(32 * 1024 * 1024,&excessive),OFSN_ERR_RESOURCE_EXHAUSTED,"大staging先拒绝");
  { WorkingMemoryLease allowed;
    status(operation.reserveWorkingBytes(9 * 1024 * 1024,&allowed),OFSN_OK,"scratch不误受policy8MiB限制");
  }
  check(f.state->managed->runtimeReservedBytes == 0,"scratch析构返还原总账");
  { std::lock_guard lock(authorityRegistry().mutex);
    authorityRegistry().policyPreparationBytes = 16 * 1024 * 1024;
  }
  WorkingMemoryLease blocked;
  status(operation.reserveWorkingBytes(1,&blocked),OFSN_ERR_RESOURCE_EXHAUSTED,"并发create准备占用同总账");
  { std::lock_guard lock(authorityRegistry().mutex); authorityRegistry().policyPreparationBytes = 0; }
  status(operation.commit([](void* raw) -> ofsn_status_t {
    WorkingMemoryLease small;
    return static_cast<OperationTicket*>(raw)->reserveWorkingBytes(2,&small);
  },&operation),OFSN_OK,"回调内租约无重锁且正常释放");
  check(f.state->managed->runtimeReservedBytes == 0,"回调租约返账");
}
void parserVectors() {
  for (const auto& value : {std::string("{\"x\":null,\"x\":null}"),std::string("{\"x\":\"\\u0000\"}"),
      std::string("{\"x\":\"\\ud800\"}"),std::string("[1]"),std::string("[NaN]")}) {
    bool refused = false; try { parse(reinterpret_cast<const uint8_t*>(value.data()),value.size(),4096,16,65536); }
    catch (const Failure& failure) { refused = failure.status == OFSN_ERR_INVALID_ARG; }
    check(refused,"严格JSON拒绝反例");
  }
  const std::string limits = "{\"groups\":\"1\",\"jsonDepth\":\"32\"}";
  const auto parsed = parse(reinterpret_cast<const uint8_t*>(limits.data()),limits.size(),4096,16,65536);
  check(parseLimits(parsed).groups == 1,"limits显式下调");
  for (const auto& bad : {std::string("{\"groups\":\"0\"}"),std::string("{\"groups\":\"513\"}"),
      std::string("{\"groups\":\"01\"}"),std::string("{\"unknown\":\"1\"}")}) {
    bool refused = false; try { parseLimits(parse(reinterpret_cast<const uint8_t*>(bad.data()),bad.size(),4096,16,65536)); }
    catch (const Failure&) { refused = true; } check(refused,"limits非法值不猜测");
  }
  Fixture f; uint64_t length = 777; Token out{};
  status(ofsn_host_authority_bind_managed_v1(reinterpret_cast<const uint8_t*>("{}"),2,out.data(),32,&length),OFSN_ERR_NOT_SUPPORTED,"无proof强保护仍拒绝");
  status(ofsn_trusted_application_authority_create_v1(reinterpret_cast<const uint8_t*>("{}"),2,out.data(),32,&length),OFSN_ERR_INVALID_ARG,"缺配置字段拒绝创建");
  check(length == 777,"不支持不改输出");
  uint64_t ownerLength = 777; Token newOwner{};
  const auto input = "{\"schemaVersion\":\"1\",\"principal\":" + principal(true,"other") + ",\"resourceDomain\":\"filesystem\",\"maximumContexts\":\"4\"}";
  status(ofsn_resource_owner_create_managed_v1(f.authority.data(),32,reinterpret_cast<const uint8_t*>(input.data()),input.size(),newOwner.data(),32,&ownerLength),OFSN_OK,"另一可信主体");
  const auto allow = bindingJSON(); status(f.publish(publication(1,1,snapshot(2,allow))),OFSN_OK,"身份策略");
  f.owner = newOwner; Token permission{}; status(f.issue(&permission),OFSN_ERR_PERMISSION_DENIED,"主体匹配不能串权");
}
struct ResourcePayload final { int value = 0; int* cleanups = nullptr; };
ofsn_status_t preparePayload(void*) { return OFSN_OK; }
ofsn_status_t touchPayload(void* raw,void* request) {
  auto* payload = static_cast<ResourcePayload*>(raw);
  ++payload->value; ++*static_cast<int*>(request); return OFSN_OK;
}
ofsn_status_t closePayload(void*,void*) { return OFSN_OK; }
void deletePayload(void* raw) noexcept {
  auto* payload = static_cast<ResourcePayload*>(raw); ++*payload->cleanups; delete payload;
}
void typedResourceVectors() {
  Fixture f; const auto allow = bindingJSON();
  status(f.publish(publication(1,1,snapshot(2,allow))),OFSN_OK,"typed资源策略");
  Token permission{}; status(f.issue(&permission),OFSN_OK,"typed资源grant");
  ofsn_context_t* context = nullptr;
  status(ofsn_verified_context_bind_v1(f.authority.data(),32,f.owner.data(),32,permission.data(),32,1,&context),OFSN_OK,"typed资源Context");
  ResourceReservation denied;
  status(reserveTypedResource(f.owner.data(),32,ResourceKind::FilesystemFile,uri,"root",128,
      f.state->managed->limits.managedBytesPerRuntime,&denied),OFSN_ERR_RESOURCE_EXHAUSTED,"payload超过Runtime总账先拒绝");
  status(reserveResource(f.owner.data(),32,128,&denied),OFSN_ERR_NOT_SUPPORTED,"managed不能绕typed字节预算");
  ResourceReservation reservation;
  status(reserveTypedResource(f.owner.data(),32,ResourceKind::FilesystemFile,uri,"root",128,4096,&reservation),OFSN_OK,"预留typed真实payload上界");
  OperationTicket open;
  status(beginOperation(f.owner.data(),32,context,uri,"filesystem.read",&open),OFSN_OK,"typed open ticket");
  int cleanups = 0;
  auto* payload = new ResourcePayload{0,&cleanups};
  Token resource{}; uint64_t length = 777;
  status(open.commitResource(preparePayload,nullptr,reservation,payload,deletePayload,resource.data(),32,&length),OFSN_OK,"typed原子发布");
  OperationTicket wrong;
  status(beginOwnedResourceOperation(f.owner.data(),32,context,resource.data(),32,ResourceKind::FilesystemFile,
      reinterpret_cast<void*>(static_cast<uintptr_t>(1)),"filesystem.read",&wrong),OFSN_ERR_PERMISSION_DENIED,"错handle只比较不解引用");
  status(beginOwnedResourceOperation(f.owner.data(),32,context,resource.data(),32,ResourceKind::Untyped,
      payload,"filesystem.read",&wrong),OFSN_ERR_INVALID_ARG,"错类型在借payload前拒绝");
  OperationTicket operation;
  status(beginOwnedResourceOperation(f.owner.data(),32,context,resource.data(),32,ResourceKind::FilesystemFile,
      payload,"filesystem.read",&operation),OFSN_OK,"owner/token/identity组合lease");
  int calls = 0;
  status(operation.commitOwnedResource(touchPayload,&calls),OFSN_OK,"同fence仅回调期借payload");
  check(calls == 1 && payload->value == 1,"真实payload副作用");
  OperationTicket pending;
  status(beginOwnedResourceOperation(f.owner.data(),32,context,resource.data(),32,ResourceKind::FilesystemFile,
      payload,"filesystem.read",&pending),OFSN_OK,"撤权前捕获lease");
  OperationTicket deniedClose;
  status(beginOwnedResourceOperation(f.owner.data(),32,context,resource.data(),32,ResourceKind::FilesystemFile,
      payload,"filesystem.read",&deniedClose),OFSN_OK,"撤权前捕获终态close lease");
  uint64_t generation = 777;
  status(ofsn_grant_revoke_v1(f.authority.data(),32,permission.data(),32,1,&generation),OFSN_OK,"typed lease后撤权");
  status(pending.commitOwnedResource(touchPayload,&calls),OFSN_ERR_PERMISSION_DENIED,"撤权先赢不触payload");
  status(deniedClose.commitCloseResource(touchPayload,&calls,true),OFSN_ERR_PERMISSION_DENIED,"终态标记不能绕过撤权前置拒绝");
  check(calls == 1 && cleanups == 0,"拒绝零副作用且资源保留cleanup");
  Token replacement{}; status(f.issue(&replacement),OFSN_OK,"同URI替代grant");
  ofsn_context_t* replacementContext = nullptr;
  status(ofsn_verified_context_bind_v1(f.authority.data(),32,f.owner.data(),32,replacement.data(),32,1,&replacementContext),OFSN_OK,"替代grant新Context");
  status(beginOwnedResourceOperation(f.owner.data(),32,replacementContext,resource.data(),32,ResourceKind::FilesystemFile,
      payload,"filesystem.read",&wrong),OFSN_ERR_PERMISSION_DENIED,"替代allow不得给旧handle续权");
  const auto stale = resource;
  status(cleanupOwnedResource(f.owner.data(),32,resource.data(),32,ResourceKind::FilesystemFile,payload),OFSN_OK,"grant失效后纯cleanup");
  check(resource == Token{} && cleanups == 1,"纯cleanup清零且恰好一次");
  status(beginOwnedResourceOperation(f.owner.data(),32,context,stale.data(),32,ResourceKind::FilesystemFile,
      payload,"filesystem.read",&wrong),OFSN_ERR_PERMISSION_DENIED,"旧resource和opaque地址不复活");
  status(f.issue(&permission),OFSN_OK,"close新grant");
  status(ofsn_verified_context_bind_v1(f.authority.data(),32,f.owner.data(),32,permission.data(),32,1,&context),OFSN_OK,"close新Context");
  ResourceReservation closing;
  status(reserveTypedResource(f.owner.data(),32,ResourceKind::FilesystemFile,uri,"root",128,4096,&closing),OFSN_OK,"close资源预留");
  payload = new ResourcePayload{0,&cleanups};
  status(beginOperation(f.owner.data(),32,context,uri,"filesystem.read",&open),OFSN_OK,"close资源open ticket");
  status(open.commitResource(preparePayload,nullptr,closing,payload,deletePayload,resource.data(),32,&length),OFSN_OK,"close资源发布");
  status(beginOwnedResourceOperation(f.owner.data(),32,context,resource.data(),32,ResourceKind::FilesystemFile,
      payload,"filesystem.read",&operation),OFSN_OK,"鉴权close lease");
  status(operation.commitCloseResource(closePayload,nullptr),OFSN_OK,"鉴权close退役原资源");
  check(cleanups == 2,"鉴权close只cleanup一次");
  status(cleanupOwnedResource(f.owner.data(),32,resource.data(),32,ResourceKind::FilesystemFile,payload),OFSN_ERR_PERMISSION_DENIED,"已close旧非零token拒绝");
  for (const bool terminal : {false,true}) {
    ResourceReservation reserved;
    status(reserveTypedResource(f.owner.data(),32,ResourceKind::FilesystemFile,uri,"root",128,4096,&reserved),OFSN_OK,"关闭错误资源预留");
    payload = new ResourcePayload{0,&cleanups};
    status(beginOperation(f.owner.data(),32,context,uri,"filesystem.read",&open),OFSN_OK,"关闭错误资源open");
    status(open.commitResource(preparePayload,nullptr,reserved,payload,deletePayload,resource.data(),32,&length),OFSN_OK,"关闭错误资源发布");
    status(beginOwnedResourceOperation(f.owner.data(),32,context,resource.data(),32,ResourceKind::FilesystemFile,
        payload,"filesystem.read",&operation),OFSN_OK,"关闭错误lease");
    int closeCalls = 0; const int before = cleanups;
    const auto closeFailure = [](void*,void* raw) -> ofsn_status_t { ++*static_cast<int*>(raw); return OFSN_FILESYSTEM_IO_ERR_CLOSE_IO; };
    status(operation.commitCloseResource(closeFailure,&closeCalls,terminal),OFSN_FILESYSTEM_IO_ERR_CLOSE_IO,"关闭回调原样传递首错");
    check(closeCalls == 1 && cleanups == before + (terminal ? 1 : 0),"只有终态关闭错误才立即cleanup");
    const auto next = beginOwnedResourceOperation(f.owner.data(),32,context,resource.data(),32,ResourceKind::FilesystemFile,
        payload,"filesystem.read",&operation);
    status(next,terminal ? OFSN_ERR_PERMISSION_DENIED : OFSN_OK,"终态错误使旧token失效，普通错误保留资源");
    if (!terminal) {
      status(operation.commitOwnedResource(touchPayload,&calls),OFSN_OK,"普通失败后仍可使用资源");
      status(cleanupOwnedResource(f.owner.data(),32,resource.data(),32,ResourceKind::FilesystemFile,payload),OFSN_OK,"普通失败资源显式cleanup");
    }
    check(closeCalls == 1 && cleanups == before+1,"关闭错误后cleanup恰好一次");
  }
}
void filesystemWatchAndScopeVectors() {
  Fixture f;
  const auto allow = bindingJSON(bindingId, "allow", uri, "subtree");
  status(f.publish(publication(1, 1, snapshot(2, allow,
      "[\"filesystem.close\",\"filesystem.link\",\"filesystem.metadata\",\"filesystem.read\",\"filesystem.watch\",\"filesystem.write\"]"))),
      OFSN_OK, "watch 与扩展动作策略发布");
  Token watchGrant{}, repl{};
  status(f.issue(&watchGrant, uri, "[\"filesystem.watch\",\"filesystem.close\"]"), OFSN_OK, "watch grant");
  ofsn_context_t* watchCtx = nullptr, *replCtx = nullptr;
  status(ofsn_verified_context_bind_v1(f.authority.data(), 32, f.owner.data(), 32, watchGrant.data(), 32, 1, &watchCtx), OFSN_OK, "watch Context");
  ResourceReservation res;
  status(reserveTypedResource(f.owner.data(), 32, ResourceKind::FilesystemWatch, uri, "root", 64, 4096, &res), OFSN_OK, "Watch 预留");
  OperationTicket t; int cleanups = 0, events = 0; auto* p = new ResourcePayload{0, &cleanups};
  Token h{}; uint64_t hlen = 0, revGen = 0;
  status(beginOperation(f.owner.data(), 32, watchCtx, uri, "filesystem.watch", &t), OFSN_OK, "watch open");
  status(t.commitResource(preparePayload, nullptr, res, p, deletePayload, h.data(), 32, &hlen), OFSN_OK, "Watch 发布");
  OperationTicket bad, poll1, pending;
  status(beginOwnedResourceOperation(f.owner.data(), 32, watchCtx, h.data(), 32, ResourceKind::FilesystemFile, p, "filesystem.watch", &bad),
      OFSN_ERR_PERMISSION_DENIED, "Watch 句柄拒 File 借用");
  status(beginOwnedResourceOperation(f.owner.data(), 32, watchCtx, h.data(), 32, ResourceKind::FilesystemWatch, p, "filesystem.watch", &poll1), OFSN_OK, "watchPoll 租约");
  status(poll1.commitOwnedResource(touchPayload, &events), OFSN_OK, "watchPoll 提交");
  status(beginOwnedResourceOperation(f.owner.data(), 32, watchCtx, h.data(), 32, ResourceKind::FilesystemWatch, p, "filesystem.watch", &pending), OFSN_OK, "watchNext 预捕获");
  status(ofsn_grant_revoke_v1(f.authority.data(), 32, watchGrant.data(), 32, 1, &revGen), OFSN_OK, "吊销 watch");
  status(pending.commitOwnedResource(touchPayload, &events), OFSN_ERR_PERMISSION_DENIED, "吊销后重验拒绝");
  check(events == 1 && cleanups == 0, "吊销零副作用");
  status(f.issue(&repl, uri, "[\"filesystem.watch\"]"), OFSN_OK, "替代 watch grant");
  status(ofsn_verified_context_bind_v1(f.authority.data(), 32, f.owner.data(), 32, repl.data(), 32, 1, &replCtx), OFSN_OK, "替代 Context");
  status(beginOwnedResourceOperation(f.owner.data(), 32, replCtx, h.data(), 32, ResourceKind::FilesystemWatch, p, "filesystem.watch", &bad),
      OFSN_ERR_PERMISSION_DENIED, "替代 grant 不得续权旧 watch");
  status(cleanupOwnedResource(f.owner.data(), 32, h.data(), 32, ResourceKind::FilesystemWatch, p), OFSN_OK, "Watch cleanup");
  check(h == Token{} && cleanups == 1, "Watch cleanup 仅一次");

  // beginOperationWithScope 对 filesystem.link / filesystem.metadata 的复合校验。
  Token roW{}, full{}; ofsn_context_t *roCtx = nullptr, *fullCtx = nullptr;
  status(f.issue(&roW, uri, "[\"filesystem.write\"]", 1, OFSN_GRANT_SCOPE_SUBTREE), OFSN_OK, "仅写 grant");
  status(ofsn_verified_context_bind_v1(f.authority.data(), 32, f.owner.data(), 32, roW.data(), 32, 1, &roCtx), OFSN_OK, "仅写 Context");
  status(beginOperationWithScope(f.owner.data(), 32, roCtx, uri.data(), uri.size(), "filesystem.write", 16, "filesystem.link", 15, &bad),
      OFSN_ERR_PERMISSION_DENIED, "缺 filesystem.link 拒绝");
  status(beginOperationWithScope(f.owner.data(), 32, roCtx, uri.data(), uri.size(), "filesystem.write", 16, "filesystem.metadata", 19, &bad),
      OFSN_ERR_PERMISSION_DENIED, "缺 filesystem.metadata 拒绝");
  status(f.issue(&full, uri, "[\"filesystem.write\",\"filesystem.link\",\"filesystem.metadata\"]", 1, OFSN_GRANT_SCOPE_SUBTREE), OFSN_OK, "复合 grant");
  status(ofsn_verified_context_bind_v1(f.authority.data(), 32, f.owner.data(), 32, full.data(), 32, 1, &fullCtx), OFSN_OK, "复合 Context");
  OperationTicket lt, mt; int calls = 0;
  status(beginOperationWithScope(f.owner.data(), 32, fullCtx, uri.data(), uri.size(), "filesystem.write", 16, "filesystem.link", 15, &lt), OFSN_OK, "link 复合票据");
  status(lt.commit([](void* r) -> ofsn_status_t { ++*static_cast<int*>(r); return OFSN_OK; }, &calls), OFSN_OK, "link 复合提交");
  status(beginOperationWithScope(f.owner.data(), 32, fullCtx, uri.data(), uri.size(), "filesystem.write", 16, "filesystem.metadata", 19, &mt), OFSN_OK, "metadata 复合捕获");
  status(ofsn_grant_revoke_v1(f.authority.data(), 32, full.data(), 32, 1, &revGen), OFSN_OK, "吊销复合 grant");
  status(mt.commit([](void* r) -> ofsn_status_t { ++*static_cast<int*>(r); return OFSN_OK; }, &calls), OFSN_ERR_PERMISSION_DENIED, "吊销后复合提交拒绝");
  check(calls == 1, "吊销后复合票据零副作用");
}
#if !defined(__EMSCRIPTEN__)
struct HostLockCapture {
  Fixture* fixture;
  std::mutex host;
  std::atomic<bool> entered{false};
  unsigned delivered = 0;
};
void hostLockAuditSink(int32_t,const char*,uint64_t,void* raw) {
  auto& capture = *static_cast<HostLockCapture*>(raw);
  capture.entered = true;
  std::lock_guard lock(capture.host);
  std::array<uint8_t,4096> bytes{}; uint64_t size = 0;
  status(ofsn_policy_query_v1(capture.fixture->authority.data(),32,bytes.data(),bytes.size(),&size),OFSN_OK,"host锁内重入Runtime");
  ++capture.delivered;
}
void concurrentAuditLockOrder() {
  Fixture f;
  HostLockCapture capture{&f, {}, false, 0};
  std::unique_lock hostLock(capture.host);
  ofsn_log_set_sink(hostLockAuditSink,&capture);
  std::thread drain([&] {
    std::array<uint8_t,4096> bytes{}; uint64_t size = 0;
    status(ofsn_policy_query_v1(f.authority.data(),32,bytes.data(),bytes.size(),&size),OFSN_OK,"并发drain query");
  });
  while (!capture.entered.load()) std::this_thread::yield();
  std::array<uint8_t,4096> bytes{}; uint64_t size = 0;
  status(ofsn_policy_query_v1(f.authority.data(),32,bytes.data(),bytes.size(),&size),OFSN_OK,"sink等待host时另一线程仍可取Runtime锁");
  hostLock.unlock(); drain.join();
  check(capture.delivered == 1 && f.state->managed->auditUsed == 0,"并发drain不重复投送");
  ofsn_log_set_sink(nullptr,nullptr);
}
void concurrentCAS() {
  Fixture f; const auto allow = bindingJSON(); const auto input = publication(1,1,snapshot(2,allow));
  const auto alternative = publication(1,2,snapshot(2,allow));
  std::atomic<bool> ready{false}; ofsn_status_t a = -999,b = -999;
  auto call = [&](const std::string& value,ofsn_status_t* result) {
    while (!ready.load()) std::this_thread::yield();
    std::array<uint8_t,4096> bytes{}; uint64_t length = 0;
    *result = ofsn_policy_publish_v1(f.authority.data(),32,reinterpret_cast<const uint8_t*>(value.data()),value.size(),bytes.data(),bytes.size(),&length);
  };
  std::thread first(call,std::cref(input),&a),second(call,std::cref(alternative),&b); ready = true;
  first.join(); second.join(); check((a == OFSN_OK && b == OFSN_ERR_BUSY) || (b == OFSN_OK && a == OFSN_ERR_BUSY),"同基线并发至多一个发布");
}
#endif
}
#if defined(OFSL_RUNTIME_CONTRACT_SUITE)
int runAuthorizationPolicyVector() {
#else
int main() {
#endif
  auditVectors(); evaluationVectors(); publicationVectors(); parserVectors(); typedResourceVectors(); catalogAndBudgetVectors();
  filesystemWatchAndScopeVectors();
#if !defined(__EMSCRIPTEN__)
  concurrentCAS(); concurrentAuditLockOrder();
#endif
  std::puts("{\"vector\":\"plan0049-policy-v1\",\"covers\":[\"T02\",\"T03\",\"T04\",\"T05\",\"T06\",\"T07\",\"T08\",\"T14\",\"T15\",\"T19\",\"T20\",\"T21\"],\"productionBootstrap\":\"not-supported\"}");
  return 0;
}
