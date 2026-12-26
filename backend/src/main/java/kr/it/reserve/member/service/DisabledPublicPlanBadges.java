package kr.it.reserve.member.service;

import com.fasterxml.jackson.databind.BeanDescription;
import com.fasterxml.jackson.databind.SerializationConfig;
import com.fasterxml.jackson.databind.module.SimpleModule;
import com.fasterxml.jackson.databind.ser.BeanPropertyWriter;
import com.fasterxml.jackson.databind.ser.BeanSerializerModifier;
import kr.it.reserve.member.dto.MemberBadges;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

import java.util.List;

@Component
@ConditionalOnProperty(name = "reserve.public-badges.enabled", havingValue = "false")
public class DisabledPublicPlanBadges extends SimpleModule {
    public DisabledPublicPlanBadges() {
        // 전체 공개 중지는 배지 전용 설정으로 명시한 경우에 적용한다.
        setSerializerModifier(new BeanSerializerModifier() {
            @Override
            public List<BeanPropertyWriter> changeProperties(SerializationConfig config, BeanDescription bean,
                                                              List<BeanPropertyWriter> properties) {
                Class<?> responseType = bean.getBeanClass();
                // 로그인한 본인의 요금제 응답에는 시험 결제로 활성화된 배지를 표시한다.
                if (responseType != MemberPlanService.Plan.class && responseType != MemberBadges.class
                        && responseType.getPackageName().startsWith("kr.it.reserve.")) {
                    properties.removeIf(property -> property.getType().getRawClass() == MemberBadges.class
                            || "verifiedBusiness".equals(property.getName()));
                }
                return properties;
            }
        });
    }
}
