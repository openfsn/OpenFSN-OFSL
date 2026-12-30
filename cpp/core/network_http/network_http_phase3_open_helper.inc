// @aiep ofsl-network-plan-0011-v2-13-oss-reuse-expansion#feature/plan0011net-http-client-lane
// HTTP.open 与 HTTP.execute 共用的 Provider 选项填充辅助函数。

[[nodiscard]] inline network::pal::HTTPProviderOpenOptions buildOpenProviderOptionsFromNormalized(
    const HTTPStreamRequest& request,
    const HTTPOpenOptions& options) {
  validateRangeHeaderConflict(request, options.range);
  std::optional<network::pal::HTTPProviderProxy> providerProxy;
  if (options.proxy.has_value()) {
    providerProxy = toProviderProxy(normalizeProxy(*options.proxy));
  }
  std::vector<network::pal::HTTPProviderCookie> providerCookies;
  if (options.cookies.has_value()) {
    if (hasRequestCookieHeader(request)) {
      throw std::invalid_argument("HTTP open Cookie header 与 cookies 参数冲突");
    }
    providerCookies.reserve(options.cookies->size());
    for (const auto& cookie : *options.cookies) {
      providerCookies.push_back(toProviderCookie(normalizeCookie(cookie)));
    }
  }
  network::pal::HTTPProviderOpenOptions providerOptions{
      *options.timeoutMs, *options.maxChunkBytes, *options.decompress,
      std::move(providerProxy), std::move(providerCookies), options.trustRef,
      *options.redirect == HTTPRedirectMode::Follow, *options.maxRedirects};
  if (options.range.has_value()) {
    providerOptions.range = network::pal::HTTPProviderRange{
        options.range->start, options.range->end};
  }
  attachV217ProviderOptions(providerOptions, options);
  return providerOptions;
}
