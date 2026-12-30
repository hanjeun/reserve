package kr.it.reserve.global.ratelimit;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
public @interface UploadRateLimit {
    ResourceRateLimiter.Upload value() default ResourceRateLimiter.Upload.OTHER;
    String[] parts();
    boolean allowGuests() default false;
    boolean requireMemberScope() default false;
}
