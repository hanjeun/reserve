package kr.it.reserve.global.scheduling;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/** 전체 서버에서 한 번만 필요한 DB 순회 작업에만 적용해요. */
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.METHOD)
public @interface SharedSweep {
    String value();
}
