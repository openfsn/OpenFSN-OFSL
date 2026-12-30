#include <cstdint>
#include <cstdio>
#include <vector>

#include "core-capi-receipt.h"
#include "ofsn_alloc.h"
#include "cpp/c_api/ofsn_collections.h"
#include "cpp/core/collections/collections_core.h"

#define CORE_CASE(key, expression) receipts.core(key, (expression))
#define CAPI_CASE(key, call, observation) do { const auto status = (call); receipts.capi(key, status, ofstd::test::ReceiptReporter::statusOk(status, (observation))); } while (false)

int main() {
  constexpr auto kind = OFSN_COLLECTIONS_VALUE_KIND_UINT64;
  ofstd::test::ReceiptReporter receipts;
  ofsl::collections::CollectionsCore core;
  ofsn_collections_t* context = nullptr;
  if (ofsn_collections_create(&context) != OFSN_OK || context == nullptr) return 90;
  const std::vector<std::uint8_t> empty;
  const std::vector<std::uint8_t> bytePayload{0x41U};
  const auto coreValue = core.valueCreate(kind, 7, empty);
  const auto coreKey = core.valueCreate(kind, 6, empty);
  const auto coreBytes = core.valueCreate(OFSN_COLLECTIONS_VALUE_KIND_BYTES, 0, bytePayload);
  auto* bytePayloadData = static_cast<std::uint8_t*>(ofsn_alloc(1));
  auto* copiedByte = static_cast<std::uint8_t*>(ofsn_alloc(4));
  auto* json = static_cast<std::uint8_t*>(ofsn_alloc(128));
  if (bytePayloadData == nullptr || copiedByte == nullptr || json == nullptr) return 90;
  bytePayloadData[0] = 0x41U;
  ofsn_collections_value_t* value = nullptr;
  ofsn_collections_value_t* key = nullptr;
  ofsn_collections_value_t* bytesValue = nullptr;
  const auto valueStatus = ofsn_collections_value_create(context, kind, 7, nullptr, 0, &value);
  if (valueStatus != OFSN_OK || value == nullptr) return 91;
  if (ofsn_collections_value_create(context, kind, 6, nullptr, 0, &key) != OFSN_OK || key == nullptr) return 92;
  if (ofsn_collections_value_create(context, OFSN_COLLECTIONS_VALUE_KIND_BYTES, 0, bytePayloadData, 1, &bytesValue) != OFSN_OK || bytesValue == nullptr) return 93;

  CORE_CASE("collections:function:valueCreate", coreValue != 0);
  receipts.capi("collections:function:valueCreate", valueStatus, ofstd::test::ReceiptReporter::statusOk(valueStatus));
  const auto coreClone = core.valueClone(coreValue);
  ofsn_collections_value_t* clone = nullptr;
  const auto cloneStatus = ofsn_collections_value_clone(context, value, &clone);
  CORE_CASE("collections:function:valueClone", coreClone != 0);
  receipts.capi("collections:function:valueClone", cloneStatus, ofstd::test::ReceiptReporter::statusOk(cloneStatus, clone != nullptr));
  core.valueDestroy(coreClone);
  const auto cloneDestroyStatus = ofsn_collections_value_destroy(context, clone);
  CORE_CASE("collections:function:valueDestroy", true);
  receipts.capi("collections:function:valueDestroy", cloneDestroyStatus,
                ofstd::test::ReceiptReporter::statusOk(cloneDestroyStatus));
  CORE_CASE("collections:function:valueGetKind", core.valueGetKind(coreValue) == kind);
  ofsn_collections_value_kind_t observedKind = 0;
  CAPI_CASE("collections:function:valueGetKind", ofsn_collections_value_get_kind(context, value, &observedKind), observedKind == kind);
  CORE_CASE("collections:function:valueGetScalar", core.valueGetScalar(coreValue) == 7);
  std::uint64_t scalar = 0;
  CAPI_CASE("collections:function:valueGetScalar", ofsn_collections_value_get_scalar(context, value, &scalar), scalar == 7);
  CORE_CASE("collections:function:valueCopyBytes", core.valueCopyBytes(coreBytes) == bytePayload);
  std::uint64_t byteLength = 0;
  CAPI_CASE("collections:function:valueCopyBytes", ofsn_collections_value_copy_bytes(context, bytesValue, copiedByte, 4, &byteLength), byteLength == 1 && copiedByte[0] == 0x41U);

  const auto coreList = core.listCreate(kind, 16, 128);
  ofsn_collections_list_t* list = nullptr;
  const auto listCreateStatus = ofsn_collections_list_create(context, kind, 16, 128, &list);
  CORE_CASE("collections:function:listCreate", coreList != 0);
  receipts.capi("collections:function:listCreate", listCreateStatus, ofstd::test::ReceiptReporter::statusOk(listCreateStatus, list != nullptr));
  CORE_CASE("collections:function:listGetSize", core.listGetSize(coreList) == 0);
  CAPI_CASE("collections:function:listGetSize", ofsn_collections_list_get_size(context, list, &byteLength), byteLength == 0);
  CORE_CASE("collections:function:listClear", (core.listClear(coreList), true));
  CAPI_CASE("collections:function:listClear", ofsn_collections_list_clear(context, list), true);
  CORE_CASE("collections:function:listAppend", (core.listAppend(coreList, coreValue), core.listGetSize(coreList) == 1));
  CAPI_CASE("collections:function:listAppend", ofsn_collections_list_append(context, list, value), true);
  const auto coreGet = core.listGet(coreList, 0);
  ofsn_collections_value_t* listed = nullptr;
  const auto getStatus = ofsn_collections_list_get(context, list, 0, &listed);
  CORE_CASE("collections:function:listGet", core.valueGetScalar(coreGet) == 7);
  receipts.capi("collections:function:listGet", getStatus, ofstd::test::ReceiptReporter::statusOk(getStatus, listed != nullptr));
  core.valueDestroy(coreGet);
  if (ofsn_collections_value_destroy(context, listed) != OFSN_OK) return 94;
  CORE_CASE("collections:function:listSet", (core.listSet(coreList, 0, coreKey), true));
  CAPI_CASE("collections:function:listSet", ofsn_collections_list_set(context, list, 0, key), true);
  CORE_CASE("collections:function:listInsert", (core.listInsert(coreList, 1, coreValue), core.listGetSize(coreList) == 2));
  CAPI_CASE("collections:function:listInsert", ofsn_collections_list_insert(context, list, 1, value), true);
  const auto coreRemoved = core.listRemove(coreList, 1);
  ofsn_collections_value_t* removed = nullptr;
  const auto removeStatus = ofsn_collections_list_remove(context, list, 1, &removed);
  CORE_CASE("collections:function:listRemove", core.valueGetScalar(coreRemoved) == 7);
  receipts.capi("collections:function:listRemove", removeStatus, ofstd::test::ReceiptReporter::statusOk(removeStatus, removed != nullptr));
  core.valueDestroy(coreRemoved);
  if (ofsn_collections_value_destroy(context, removed) != OFSN_OK) return 95;

  const auto coreDeque = core.dequeCreate(kind, 16, 128);
  ofsn_collections_deque_t* deque = nullptr;
  const auto dequeCreateStatus = ofsn_collections_deque_create(context, kind, 16, 128, &deque);
  CORE_CASE("collections:function:dequeCreate", coreDeque != 0);
  receipts.capi("collections:function:dequeCreate", dequeCreateStatus, ofstd::test::ReceiptReporter::statusOk(dequeCreateStatus, deque != nullptr));
  CORE_CASE("collections:function:dequeGetSize", core.dequeGetSize(coreDeque) == 0);
  CAPI_CASE("collections:function:dequeGetSize", ofsn_collections_deque_get_size(context, deque, &byteLength), byteLength == 0);
  CORE_CASE("collections:function:dequeClear", (core.dequeClear(coreDeque), true));
  CAPI_CASE("collections:function:dequeClear", ofsn_collections_deque_clear(context, deque), true);
  CORE_CASE("collections:function:dequePush", (core.dequePush(coreDeque, OFSN_COLLECTIONS_DEQUE_END_BACK, coreValue), true));
  CAPI_CASE("collections:function:dequePush", ofsn_collections_deque_push(context, deque, OFSN_COLLECTIONS_DEQUE_END_BACK, value), true);
  const auto corePeek = core.dequePeek(coreDeque, OFSN_COLLECTIONS_DEQUE_END_BACK);
  ofsn_collections_value_t* peeked = nullptr;
  std::int32_t present = 0;
  const auto peekStatus = ofsn_collections_deque_peek(context, deque, OFSN_COLLECTIONS_DEQUE_END_BACK, &peeked, &present);
  CORE_CASE("collections:function:dequePeek", corePeek.has_value());
  receipts.capi("collections:function:dequePeek", peekStatus, ofstd::test::ReceiptReporter::statusOk(peekStatus, present == 1 && peeked != nullptr));
  core.valueDestroy(*corePeek);
  if (ofsn_collections_value_destroy(context, peeked) != OFSN_OK) return 96;
  const auto corePop = core.dequePop(coreDeque, OFSN_COLLECTIONS_DEQUE_END_BACK);
  ofsn_collections_value_t* popped = nullptr;
  const auto popStatus = ofsn_collections_deque_pop(context, deque, OFSN_COLLECTIONS_DEQUE_END_BACK, &popped, &present);
  CORE_CASE("collections:function:dequePop", corePop.has_value());
  receipts.capi("collections:function:dequePop", popStatus, ofstd::test::ReceiptReporter::statusOk(popStatus, present == 1 && popped != nullptr));
  core.valueDestroy(*corePop);
  if (ofsn_collections_value_destroy(context, popped) != OFSN_OK) return 97;

  const auto coreMap = core.mapCreate(kind, kind, 16, 128);
  ofsn_collections_map_t* map = nullptr;
  const auto mapCreateStatus = ofsn_collections_map_create(context, kind, kind, 16, 128, &map);
  CORE_CASE("collections:function:mapCreate", coreMap != 0);
  receipts.capi("collections:function:mapCreate", mapCreateStatus, ofstd::test::ReceiptReporter::statusOk(mapCreateStatus, map != nullptr));
  CORE_CASE("collections:function:mapGetSize", core.mapGetSize(coreMap) == 0);
  CAPI_CASE("collections:function:mapGetSize", ofsn_collections_map_get_size(context, map, &byteLength), byteLength == 0);
  CORE_CASE("collections:function:mapClear", (core.mapClear(coreMap), true));
  CAPI_CASE("collections:function:mapClear", ofsn_collections_map_clear(context, map), true);
  CORE_CASE("collections:function:mapPut", !core.mapPut(coreMap, coreKey, coreValue));
  CAPI_CASE("collections:function:mapPut", ofsn_collections_map_put(context, map, key, value, &present), present == 0);
  const auto coreMapped = core.mapGet(coreMap, coreKey);
  ofsn_collections_value_t* mapped = nullptr;
  const auto mapGetStatus = ofsn_collections_map_get(context, map, key, &mapped, &present);
  CORE_CASE("collections:function:mapGet", coreMapped.has_value());
  receipts.capi("collections:function:mapGet", mapGetStatus, ofstd::test::ReceiptReporter::statusOk(mapGetStatus, present == 1 && mapped != nullptr));
  core.valueDestroy(*coreMapped);
  if (ofsn_collections_value_destroy(context, mapped) != OFSN_OK) return 98;
  const auto coreMapRemoved = core.mapRemove(coreMap, coreKey);
  ofsn_collections_value_t* mapRemoved = nullptr;
  const auto mapRemoveStatus = ofsn_collections_map_remove(context, map, key, &mapRemoved, &present);
  CORE_CASE("collections:function:mapRemove", coreMapRemoved.has_value());
  receipts.capi("collections:function:mapRemove", mapRemoveStatus, ofstd::test::ReceiptReporter::statusOk(mapRemoveStatus, present == 1 && mapRemoved != nullptr));
  core.valueDestroy(*coreMapRemoved);
  if (ofsn_collections_value_destroy(context, mapRemoved) != OFSN_OK) return 99;

  const auto coreSet = core.setCreate(kind, 16, 128);
  ofsn_collections_set_t* set = nullptr;
  const auto setCreateStatus = ofsn_collections_set_create(context, kind, 16, 128, &set);
  CORE_CASE("collections:function:setCreate", coreSet != 0);
  receipts.capi("collections:function:setCreate", setCreateStatus, ofstd::test::ReceiptReporter::statusOk(setCreateStatus, set != nullptr));
  CORE_CASE("collections:function:setGetSize", core.setGetSize(coreSet) == 0);
  CAPI_CASE("collections:function:setGetSize", ofsn_collections_set_get_size(context, set, &byteLength), byteLength == 0);
  CORE_CASE("collections:function:setClear", (core.setClear(coreSet), true));
  CAPI_CASE("collections:function:setClear", ofsn_collections_set_clear(context, set), true);
  CORE_CASE("collections:function:setAdd", core.setAdd(coreSet, coreValue));
  CAPI_CASE("collections:function:setAdd", ofsn_collections_set_add(context, set, value, &present), present == 1);
  CORE_CASE("collections:function:setContains", core.setContains(coreSet, coreValue));
  CAPI_CASE("collections:function:setContains", ofsn_collections_set_contains(context, set, value, &present), present == 1);
  CORE_CASE("collections:function:setRemove", core.setRemove(coreSet, coreValue));
  CAPI_CASE("collections:function:setRemove", ofsn_collections_set_remove(context, set, value, &present), present == 1);

  core.listAppend(coreList, coreValue);
  core.listAppend(coreList, coreKey);
  if (ofsn_collections_list_append(context, list, value) != OFSN_OK || ofsn_collections_list_append(context, list, key) != OFSN_OK) return 100;
  CORE_CASE("collections:function:listSort", (core.listSort(coreList, OFSN_COLLECTIONS_SORT_ORDER_ASCENDING, 0, 2), true));
  CAPI_CASE("collections:function:listSort", ofsn_collections_list_sort(context, list, OFSN_COLLECTIONS_SORT_ORDER_ASCENDING, 0, 2), true);
  const auto coreSearch = core.listBinarySearch(coreList, coreKey, OFSN_COLLECTIONS_SORT_ORDER_ASCENDING, 0, 2);
  std::uint64_t index = 0;
  const auto searchStatus = ofsn_collections_list_binary_search(context, list, key, OFSN_COLLECTIONS_SORT_ORDER_ASCENDING, 0, 2, &index, &present);
  CORE_CASE("collections:function:listBinarySearch", coreSearch.has_value());
  receipts.capi("collections:function:listBinarySearch", searchStatus, ofstd::test::ReceiptReporter::statusOk(searchStatus, present == 1));
  CORE_CASE("collections:function:listReverse", (core.listReverse(coreList, 0, 2), true));
  CAPI_CASE("collections:function:listReverse", ofsn_collections_list_reverse(context, list, 0, 2), true);
  CORE_CASE("collections:function:listRotate", (core.listRotate(coreList, 0, 2, 1), true));
  CAPI_CASE("collections:function:listRotate", ofsn_collections_list_rotate(context, list, 0, 2, 1), true);
  CORE_CASE("collections:function:listEqual", core.listEqual(coreList, coreList));
  CAPI_CASE("collections:function:listEqual", ofsn_collections_list_equal(context, list, list, &present), present == 1);

  const auto coreJson = core.valueEncodeCanonicalJson(coreValue);
  std::uint64_t jsonLength = 0;
  CORE_CASE("collections:function:valueEncodeCanonicalJson", !coreJson.empty());
  CAPI_CASE("collections:function:valueEncodeCanonicalJson", ofsn_collections_value_encode_canonical_json(context, value, json, 128, &jsonLength), jsonLength > 0);
  const auto coreDecoded = core.valueDecodeCanonicalJson(kind, coreJson, 8, 32, 128);
  ofsn_collections_value_t* decoded = nullptr;
  const auto decodeStatus = ofsn_collections_value_decode_canonical_json(context, kind, json, jsonLength, 8, 32, 128, &decoded);
  CORE_CASE("collections:function:valueDecodeCanonicalJson", coreDecoded != 0);
  receipts.capi("collections:function:valueDecodeCanonicalJson", decodeStatus, ofstd::test::ReceiptReporter::statusOk(decodeStatus, decoded != nullptr));
  core.valueDestroy(coreDecoded);
  if (ofsn_collections_value_destroy(context, decoded) != OFSN_OK) return 101;

  core.listDestroy(coreList); CORE_CASE("collections:function:listDestroy", true);
  const auto listDestroyRace = ofstd::test::concurrentDestroy([&] { return ofsn_collections_list_destroy(context, list); });
  const auto listDestroyStatus = ofstd::test::destroyRaceWinner(listDestroyRace);
  const auto listRepeatedDestroyStatus = ofstd::test::destroyRaceLoser(listDestroyRace);
  receipts.capi("collections:function:listDestroy", listDestroyStatus, ofstd::test::ReceiptReporter::statusOk(listDestroyStatus));
  const auto listUseAfterDestroyStatus = ofsn_collections_list_get_size(context, list, &byteLength);
  receipts.lifecycle("collections:resource:List",
                     listDestroyStatus == OFSN_OK && listRepeatedDestroyStatus == OFSN_ERR_NOT_INITIALIZED,
                     listDestroyStatus == OFSN_OK && listUseAfterDestroyStatus == OFSN_ERR_NOT_INITIALIZED,
                     ofstd::test::destroyRaceSucceeded(listDestroyRace));
  core.dequeDestroy(coreDeque); CORE_CASE("collections:function:dequeDestroy", true);
  const auto dequeDestroyRace = ofstd::test::concurrentDestroy([&] { return ofsn_collections_deque_destroy(context, deque); });
  const auto dequeDestroyStatus = ofstd::test::destroyRaceWinner(dequeDestroyRace);
  const auto dequeRepeatedDestroyStatus = ofstd::test::destroyRaceLoser(dequeDestroyRace);
  receipts.capi("collections:function:dequeDestroy", dequeDestroyStatus, ofstd::test::ReceiptReporter::statusOk(dequeDestroyStatus));
  const auto dequeUseAfterDestroyStatus = ofsn_collections_deque_get_size(context, deque, &byteLength);
  receipts.lifecycle("collections:resource:Deque",
                     dequeDestroyStatus == OFSN_OK && dequeRepeatedDestroyStatus == OFSN_ERR_NOT_INITIALIZED,
                     dequeDestroyStatus == OFSN_OK && dequeUseAfterDestroyStatus == OFSN_ERR_NOT_INITIALIZED,
                     ofstd::test::destroyRaceSucceeded(dequeDestroyRace));
  core.mapDestroy(coreMap); CORE_CASE("collections:function:mapDestroy", true);
  const auto mapDestroyRace = ofstd::test::concurrentDestroy([&] { return ofsn_collections_map_destroy(context, map); });
  const auto mapDestroyStatus = ofstd::test::destroyRaceWinner(mapDestroyRace);
  const auto mapRepeatedDestroyStatus = ofstd::test::destroyRaceLoser(mapDestroyRace);
  receipts.capi("collections:function:mapDestroy", mapDestroyStatus, ofstd::test::ReceiptReporter::statusOk(mapDestroyStatus));
  const auto mapUseAfterDestroyStatus = ofsn_collections_map_get_size(context, map, &byteLength);
  receipts.lifecycle("collections:resource:Map",
                     mapDestroyStatus == OFSN_OK && mapRepeatedDestroyStatus == OFSN_ERR_NOT_INITIALIZED,
                     mapDestroyStatus == OFSN_OK && mapUseAfterDestroyStatus == OFSN_ERR_NOT_INITIALIZED,
                     ofstd::test::destroyRaceSucceeded(mapDestroyRace));
  core.setDestroy(coreSet); CORE_CASE("collections:function:setDestroy", true);
  const auto setDestroyRace = ofstd::test::concurrentDestroy([&] { return ofsn_collections_set_destroy(context, set); });
  const auto setDestroyStatus = ofstd::test::destroyRaceWinner(setDestroyRace);
  const auto setRepeatedDestroyStatus = ofstd::test::destroyRaceLoser(setDestroyRace);
  receipts.capi("collections:function:setDestroy", setDestroyStatus, ofstd::test::ReceiptReporter::statusOk(setDestroyStatus));
  const auto setUseAfterDestroyStatus = ofsn_collections_set_get_size(context, set, &byteLength);
  receipts.lifecycle("collections:resource:Set",
                     setDestroyStatus == OFSN_OK && setRepeatedDestroyStatus == OFSN_ERR_NOT_INITIALIZED,
                     setDestroyStatus == OFSN_OK && setUseAfterDestroyStatus == OFSN_ERR_NOT_INITIALIZED,
                     ofstd::test::destroyRaceSucceeded(setDestroyRace));
  core.valueDestroy(coreValue); core.valueDestroy(coreKey); core.valueDestroy(coreBytes);
  const auto valueDestroyRace = ofstd::test::concurrentDestroy([&] { return ofsn_collections_value_destroy(context, value); });
  const auto valueDestroyStatus = ofstd::test::destroyRaceWinner(valueDestroyRace);
  const auto valueRepeatedDestroyStatus = ofstd::test::destroyRaceLoser(valueDestroyRace);
  const auto valueUseAfterDestroyStatus = ofsn_collections_value_get_scalar(context, value, &scalar);
  receipts.lifecycle("collections:resource:Value",
                     valueDestroyStatus == OFSN_OK && valueRepeatedDestroyStatus == OFSN_ERR_NOT_INITIALIZED,
                     valueDestroyStatus == OFSN_OK && valueUseAfterDestroyStatus == OFSN_ERR_NOT_INITIALIZED,
                     ofstd::test::destroyRaceSucceeded(valueDestroyRace));
  if (ofsn_collections_value_destroy(context, key) != OFSN_OK
      || ofsn_collections_value_destroy(context, bytesValue) != OFSN_OK) return 102;
  if (ofsn_collections_destroy(context) != OFSN_OK) return 103;
  const auto result = receipts.finish("collections");
  ofsn_free(bytePayloadData);
  ofsn_free(copiedByte);
  ofsn_free(json);
  return result;
}

#undef CAPI_CASE
#undef CORE_CASE
