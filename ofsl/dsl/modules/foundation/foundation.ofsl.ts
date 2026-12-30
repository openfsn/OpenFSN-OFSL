// @aiep ofsl-ofstd-v0-1-0-foundation-ssot-plan#feature/contract-composition
// @aiep ofsl-ofstd-v0-1-0-foundation-ssot-plan#feature/foundation-intake
// @aiep ofsl-ofstd-v0-1-0-foundation-ssot-plan#feature/type-ssot
// @aiep ofsl-ofstd-v0-1-0-foundation-ssot-plan#feature/foundation-conformance
/**
 * @ofsl.file.module ofsl.foundation
 * @ofsl.file.idlModule foundation
 * @ofsl.file.version 2.0.0
 * @ofsl.file.contractKind foundation
 * @ofsl.foundation.symbol {"header":"alloc","name":"ofsn_alloc","result":{"type":"pointer","pointee":"void","ownership":"caller","nullable":true},"params":[{"name":"size","type":"uint64"}],"v2":{"action":"move","exposure":"native_runtime_abi","publicOwner":"runtime.allocator.Allocator","publicSubject":null,"publicVerb":null,"cSymbol":null}}
 * @ofsl.foundation.symbol {"header":"alloc","name":"ofsn_free","result":{"type":"void"},"params":[{"name":"ptr","type":"pointer","pointee":"void","ownership":"transfer","nullable":true}],"v2":{"action":"move","exposure":"native_runtime_abi","publicOwner":"runtime.allocator.Allocator","publicSubject":null,"publicVerb":null,"cSymbol":null}}
 * @ofsl.foundation.symbol {"header":"status","name":"ofsn_status_message","result":{"type":"cstring","ownership":"static","nullable":false},"params":[{"name":"status","type":"status"}],"v2":{"action":"move","exposure":"portable_api","publicOwner":"foundation.Status","publicSubject":"status_message","publicVerb":"get","cSymbol":"ofsn_status_message_get","publicMethod":"message"}}
 * @ofsl.foundation.symbol {"header":"status","name":"ofsn_status_name","result":{"type":"cstring","ownership":"static","nullable":false},"params":[{"name":"status","type":"status"}],"v2":{"action":"move","exposure":"portable_api","publicOwner":"foundation.Status","publicSubject":"status_name","publicVerb":"get","cSymbol":"ofsn_status_name_get","publicMethod":"name"}}
 * @ofsl.foundation.symbol {"header":"random","name":"ofsn_random_bytes","result":{"type":"status"},"params":[{"name":"out","type":"pointer","pointee":"uint8","ownership":"borrow","nullable":true},{"name":"outLen","type":"uint64"}],"v2":{"action":"move","exposure":"portable_api","publicOwner":"foundation.SecureRandom","publicSubject":"random","publicVerb":"fill","cSymbol":"ofsn_random_fill","publicMethod":"fill","threadSafe":true}}
 * @ofsl.foundation.symbol {"header":"abi","name":"ofsn_abi_get_version","result":{"type":"status"},"params":[{"name":"outVersion","type":"version","direction":"out","ownership":"borrow","nullable":true}],"v2":{"action":"move","exposure":"portable_api","publicOwner":"foundation.Version","publicSubject":"version","publicVerb":"get","cSymbol":"ofsn_version_get","publicMethod":"get"}}
 * @ofsl.foundation.symbol {"header":"abi","name":"ofsn_abi_get_capability_version","result":{"type":"status"},"params":[{"name":"capability","type":"capability"},{"name":"outVersion","type":"version","direction":"out","ownership":"borrow","nullable":true},{"name":"outSupported","type":"int32","direction":"out","ownership":"borrow","nullable":true}],"v2":{"action":"move","exposure":"portable_api","publicOwner":"foundation.Capability","publicSubject":"capability","publicVerb":"query","cSymbol":"ofsn_capability_query","publicMethod":"query"}}
 * @ofsl.foundation.error {"name":"OFSN_OK","code":0,"message":"ok"}
 * @ofsl.foundation.error {"name":"OFSN_ERR_NULL_PTR","code":-1,"message":"null pointer"}
 * @ofsl.foundation.error {"name":"OFSN_ERR_INVALID_ARG","code":-2,"message":"invalid argument"}
 * @ofsl.foundation.error {"name":"OFSN_ERR_BUFFER_TOO_SMALL","code":-3,"message":"buffer too small"}
 * @ofsl.foundation.error {"name":"OFSN_ERR_NOT_INITIALIZED","code":-4,"message":"not initialized"}
 * @ofsl.foundation.error {"name":"OFSN_ERR_NOT_SUPPORTED","code":-5,"message":"not supported"}
 * @ofsl.foundation.error {"name":"OFSN_ERR_RESOURCE_EXHAUSTED","code":-6,"message":"resource exhausted"}
 * @ofsl.foundation.error {"name":"OFSN_ERR_BUSY","code":-7,"message":"busy"}
 * @ofsl.foundation.error {"name":"OFSN_ERR_TIMEOUT","code":-8,"message":"timeout"}
 * @ofsl.foundation.error {"name":"OFSN_ERR_PERMISSION_DENIED","code":-9,"message":"permission denied"}
 * @ofsl.foundation.error {"name":"OFSN_ERR_INTERNAL","code":-999,"message":"internal error"}
 * @ofsl.foundation.capability {"name":"FOUNDATION","id":1,"available":true}
 * @ofsl.foundation.capability {"name":"MEMORY","id":2,"available":true}
 * @ofsl.foundation.capability {"name":"STATUS","id":3,"available":true}
 * @ofsl.foundation.capability {"name":"RANDOM","id":4,"available":true}
 * @ofsl.foundation.capability {"name":"TIME","id":5,"available":true}
 * @ofsl.foundation.capability {"name":"DETERMINISTIC_RANDOM","id":6,"available":true}
 * @ofsl.foundation.capability {"name":"ATOMIC","id":7,"available":true}
 * @ofsl.foundation.capability {"name":"SYNCHRONIZATION","id":8,"available":true}
 * @ofsl.foundation.capability {"name":"BLOCKING_WAIT","id":9,"available":true}
 * @ofsl.foundation.capability {"name":"EXECUTION","id":10,"available":true}
 * @ofsl.foundation.capability {"name":"HOST_CALLBACKS","id":11,"available":true}
 * @ofsl.foundation.capability {"name":"PARALLEL_THREADS","id":12,"available":true}
 */
/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class Foundation {}
