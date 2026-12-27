import { Children, type ReactNode } from "react";
import { Swiper, SwiperSlide } from "swiper/react";
import { FreeMode, Mousewheel } from "swiper/modules";
import "swiper/css";
import "swiper/css/free-mode";

export default function SwiperRail({ children }: { children: ReactNode }) {
  const items = Children.toArray(children);
  return (
    <div className="-mx-4 lg:-mx-10">
      <Swiper
        modules={[FreeMode, Mousewheel]}
        slidesPerView="auto"
        spaceBetween={14}
        freeMode={{ enabled: true, momentumRatio: 0.7 }}
        mousewheel={{ forceToAxis: true }}
        className="!px-4 !pt-1.5 !pb-2 lg:!px-10"
      >
        {items.map((child, idx) => (
          <SwiperSlide key={idx} className="!w-auto">
            {child}
          </SwiperSlide>
        ))}
      </Swiper>
    </div>
  );
}
