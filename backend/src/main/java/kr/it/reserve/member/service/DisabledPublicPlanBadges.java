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
@ConditionalOnProperty(name = "reserve.business-plan.enabled", havingValue = "false", matchIfMissing = true)
public class DisabledPublicPlanBadges extends SimpleModule {
    public DisabledPublicPlanBadges() {
        // 댓글·예약·가게 등 같은 공개 배지를 사용하는 HTTP 응답을 한 경계에서 닫는다.
        setSerializerModifier(new BeanSerializerModifier() {
            @Override
            public List<BeanPropertyWriter> changeProperties(SerializationConfig config, BeanDescription bean,
                                                              List<BeanPropertyWriter> properties) {
                if (bean.getBeanClass() != MemberPlanService.Plan.class && bean.getBeanClass() != MemberBadges.class
                        && bean.getBeanClass().getPackageName().startsWith("kr.it.reserve.")) {
                    properties.removeIf(property -> property.getType().getRawClass() == MemberBadges.class
                            || "verifiedBusiness".equals(property.getName()));
                }
                return properties;
            }
        });
    }
}
