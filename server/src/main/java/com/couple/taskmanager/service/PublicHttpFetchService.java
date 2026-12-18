package com.couple.taskmanager.service;

import io.netty.resolver.AddressResolver;
import io.netty.resolver.AddressResolverGroup;
import io.netty.resolver.AbstractAddressResolver;
import io.netty.util.concurrent.EventExecutor;
import io.netty.util.concurrent.Promise;
import org.springframework.stereotype.Service;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;
import reactor.netty.http.client.HttpClient;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.time.Duration;
import java.util.List;
import java.util.Locale;

@Service
public class PublicHttpFetchService {

    private static final Duration TIMEOUT = Duration.ofSeconds(12);
    private static final int MAX_REDIRECTS = 4;
    private static final int MAX_HTML_BYTES = 2 * 1024 * 1024;
    private static final int MAX_IMAGE_BYTES = 8 * 1024 * 1024;

    public record FetchResult(byte[] body, String contentType, URI uri) {}

    public FetchResult fetchHtml(String url) throws IOException {
        return fetch(url, false);
    }

    public FetchResult fetchImage(String url) throws IOException {
        return fetch(url, true);
    }

    private FetchResult fetch(String url, boolean image) throws IOException {
        try {
            return fetchHop(requirePublicUrlSyntax(URI.create(url)), image, MAX_REDIRECTS).block(TIMEOUT);
        } catch (RuntimeException e) {
            throw new IOException("Unable to fetch a supported resource from a public website", e);
        }
    }

    private Mono<FetchResult> fetchHop(URI uri, boolean image, int redirectsLeft) {
        return Mono.fromCallable(() -> resolvePublicAddresses(uri.getHost()))
                .subscribeOn(Schedulers.boundedElastic())
                .flatMap(addresses -> {
                    try {
                        int port = uri.getPort() != -1 ? uri.getPort() : ("https".equals(uri.getScheme()) ? 443 : 80);
                        var resolver = pinnedResolver(addresses, port);
                        return HttpClient.newConnection()
                                .resolver(resolver)
                                .followRedirect(false)
                                .disableRetry(true)
                                .headers(headers -> headers
                                        .set("Accept", image ? "image/png,image/jpeg,image/gif,image/webp" : "text/html,application/xhtml+xml")
                                        .set("Accept-Language", "fr-CA,fr;q=0.9,en;q=0.8")
                                        .set("User-Agent", "Mozilla/5.0"))
                                .get().uri(uri.toASCIIString())
                                .response((response, content) -> {
                                    int status = response.status().code();
                                    if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                                        String location = response.responseHeaders().get("Location");
                                        if (redirectsLeft == 0 || location == null || location.length() > 4096) {
                                            return Mono.error(new IOException("Invalid or excessive redirects"));
                                        }
                                        URI next = requirePublicUrlSyntax(uri.resolve(location));
                                        if ("https".equals(uri.getScheme()) && !"https".equals(next.getScheme())) {
                                            return Mono.error(new IOException("Insecure redirect"));
                                        }
                                        return fetchHop(next, image, redirectsLeft - 1);
                                    }
                                    if (status < 200 || status >= 300) {
                                        return Mono.error(new IOException("Website returned HTTP " + status));
                                    }
                                    String type = response.responseHeaders().get("Content-Type", "");
                                    String mime = type.split(";", 2)[0].strip().toLowerCase(Locale.ROOT);
                                    int sizeLimit = image ? MAX_IMAGE_BYTES : MAX_HTML_BYTES;
                                    if (!supportedType(mime, image) || Long.parseLong(response.responseHeaders().get("Content-Length", "0")) > sizeLimit) {
                                        return Mono.error(new IOException("Unsupported or oversized website response"));
                                    }
                                    return content.asByteArray()
                                            .collect(java.io.ByteArrayOutputStream::new, (body, chunk) -> {
                                                if (chunk.length > sizeLimit - body.size()) {
                                                    throw new IllegalArgumentException("Website response exceeds size limit");
                                                }
                                                body.writeBytes(chunk);
                                            })
                                            .map(body -> {
                                                byte[] bytes = body.toByteArray();
                                                if (image && !matchesImageSignature(bytes, mime)) {
                                                    throw new IllegalArgumentException("Website response does not match image type");
                                                }
                                                return new FetchResult(bytes, type, uri);
                                            });
                                })
                                .single()
                                .doFinally(signal -> resolver.close());
                    } catch (RuntimeException e) {
                        return Mono.error(e);
                    }
                });
    }

    static URI requirePublicUrlSyntax(URI uri) {
        String scheme = uri.getScheme();
        if (uri.toString().length() > 4096 || (!"http".equals(scheme) && !"https".equals(scheme))
                || uri.getHost() == null || uri.getRawUserInfo() != null
                || (uri.getPort() != -1 && uri.getPort() != ("https".equals(scheme) ? 443 : 80))) {
            throw new IllegalArgumentException("Expected a public HTTP or HTTPS URL");
        }
        String host = uri.getHost().toLowerCase(Locale.ROOT).replaceFirst("[.]$", "");
        if ((!host.contains(".") && !host.contains(":")) || host.endsWith(".localhost")
                || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".home.arpa")
                || host.contains("%")) {
            throw new IllegalArgumentException("Expected a public hostname");
        }
        // Reactor Netty can bypass a resolver for numeric addresses. Validate these before making a request.
        if (host.startsWith("[") || host.matches("[0-9.]+")) {
            try {
                if (!isPublicAddress(InetAddress.getByName(host))) {
                    throw new IllegalArgumentException("Expected a public IP address");
                }
            } catch (UnknownHostException e) {
                throw new IllegalArgumentException("Invalid IP address", e);
            }
        }
        return uri;
    }

    private static List<InetAddress> resolvePublicAddresses(String host) throws IOException {
        List<InetAddress> addresses = List.of(InetAddress.getAllByName(host));
        if (addresses.isEmpty() || addresses.stream().anyMatch(address -> !isPublicAddress(address))) {
            throw new IOException("Hostname does not resolve exclusively to public addresses");
        }
        return addresses;
    }

    private static AddressResolverGroup<InetSocketAddress> pinnedResolver(List<InetAddress> addresses, int port) {
        List<InetSocketAddress> destinations = addresses.stream()
                .map(address -> new InetSocketAddress(address, port)).toList();
        return new AddressResolverGroup<>() {
            @Override
            protected AddressResolver<InetSocketAddress> newResolver(EventExecutor executor) {
                return new AbstractAddressResolver<InetSocketAddress>(executor, InetSocketAddress.class) {
                    @Override
                    protected boolean doIsResolved(InetSocketAddress address) {
                        return destinations.contains(address);
                    }

                    @Override
                    protected void doResolve(InetSocketAddress unresolved, Promise<InetSocketAddress> promise) {
                        promise.setSuccess(destinations.getFirst());
                    }

                    @Override
                    protected void doResolveAll(InetSocketAddress unresolved, Promise<List<InetSocketAddress>> promise) {
                        promise.setSuccess(destinations);
                    }
                };
            }
        };
    }

    static boolean isPublicAddress(InetAddress address) {
        byte[] bytes = address.getAddress();
        int a = bytes[0] & 255, b = bytes[1] & 255, c = bytes[2] & 255;
        if (bytes.length == 4) {
            return a != 0 && a != 10 && a != 127 && a < 224
                    && !(a == 100 && b >= 64 && b <= 127)
                    && !(a == 169 && b == 254) && !(a == 172 && b >= 16 && b <= 31)
                    && !(a == 192 && (b == 168 || b == 0 || (b == 88 && c == 99)))
                    && !(a == 198 && (b == 18 || b == 19 || (b == 51 && c == 100)))
                    && !(a == 203 && b == 0 && c == 113);
        }
        // Limit IPv6 to global unicast and exclude special-purpose and transition ranges.
        return (a & 0xe0) == 0x20
                && !(a == 0x20 && b == 1 && (c < 2 || (c == 0x0d && (bytes[3] & 255) == 0xb8)))
                && !(a == 0x20 && b == 2) && !(a == 0x3f && b == 0xff);
    }

    private static boolean supportedType(String mime, boolean image) {
        return image ? List.of("image/png", "image/jpeg", "image/gif", "image/webp").contains(mime)
                : "text/html".equals(mime) || "application/xhtml+xml".equals(mime);
    }

    static boolean matchesImageSignature(byte[] bytes, String mime) {
        return switch (mime) {
            case "image/png" -> startsAt(bytes, 0, 137, 80, 78, 71, 13, 10, 26, 10);
            case "image/jpeg" -> startsAt(bytes, 0, 255, 216, 255);
            case "image/gif" -> startsAt(bytes, 0, 'G', 'I', 'F', '8', '7', 'a')
                    || startsAt(bytes, 0, 'G', 'I', 'F', '8', '9', 'a');
            case "image/webp" -> startsAt(bytes, 0, 'R', 'I', 'F', 'F') && startsAt(bytes, 8, 'W', 'E', 'B', 'P');
            default -> false;
        };
    }

    private static boolean startsAt(byte[] bytes, int offset, int... signature) {
        if (bytes.length < offset + signature.length) return false;
        for (int i = 0; i < signature.length; i++) {
            if ((bytes[offset + i] & 255) != signature[i]) return false;
        }
        return true;
    }
}
