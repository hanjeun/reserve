package kr.it.reserve.store.util;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class StorePublicImageTest {
    @Test
    void allowsOnlyThisStoresServerIssuedPublicIdAndAnUnsignedObject() {
        String id = java.util.UUID.randomUUID().toString();
        String other = java.util.UUID.randomUUID().toString();
        String folder = "https://cdn.reserve.it.kr/users/8/stores/" + id;
        String cover = folder + "/thumbnails/cover.webp";
        String detail = folder + "/images/photo.png";
        assertThat(StorePublicImage.thumbnail(cover, 42L, id, "")).isEqualTo(cover);
        assertThat(StorePublicImage.detail(detail, 42L, id)).isEqualTo(detail);
        assertThat(StorePublicImage.thumbnail(cover, 42L, other, "")).isNull();
        assertThat(StorePublicImage.detail(detail, 42L, other)).isNull();
        assertThat(StorePublicImage.thumbnail(cover, 42L, ".*", "")).isNull();
        assertThat(StorePublicImage.thumbnail(cover + "?private=1", 42L, id, "")).isNull();
        assertThat(StorePublicImage.thumbnail(detail, 42L, id, "")).isNull();
        assertThat(StorePublicImage.detail("https://cdn.reserve.it.kr/users/8/businesses/photo.png", 42L, id)).isNull();
    }

    @Test
    void validatesTheThumbnailInTheConfiguredStorageNamespace() {
        String cdn = "https://cdn.reserve.it.kr";
        String path = "/users/7/stores/42/thumbnails/main.webp";
        String local = cdn + "/local" + path;
        assertThat(StorePublicImage.thumbnail(cdn + path, 42L)).isEqualTo(cdn + path);
        assertThat(StorePublicImage.thumbnail(local, 42L, "local")).isEqualTo(local);
        assertThat(StorePublicImage.thumbnail(local, 42L)).isNull();
        assertThat(StorePublicImage.thumbnail(cdn + path, 42L, "local")).isNull();
        assertThat(StorePublicImage.thumbnail(local, 41L, "local")).isNull();
        assertThat(StorePublicImage.thumbnail(local + "?signed=fixture", 42L, "local")).isNull();
        assertThat(StorePublicImage.thumbnail(local.replace("/thumbnails/", "/images/"), 42L, "local")).isNull();
    }
}
