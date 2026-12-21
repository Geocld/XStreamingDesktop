// Build with c++ -std=c++20 tests/directCadence.cpp -o /tmp/directCadence
#include "../native/video/linux/cadence.hpp"
#include <cassert>

int main() {
    XS::Cadence cadence;
    uint64_t pts=0;
    auto feed=[&](unsigned fps, auto diff) {
        for(int i=0;i<90;++i)
            cadence.observe(pts+=1'000'000'000/fps,diff(i));
    };
    auto still=[](int){return 0.01;};
    auto unique=[](int){return 9.0;};
    auto repeat=[](int i){return i%2 ? 0.1 : 8.0;};
    feed(60,still);
    assert(!cadence.detected);
    feed(60,repeat);
    assert(cadence.detected==30);
    feed(60,unique);
    assert(cadence.detected==60);
    feed(60,still);
    assert(cadence.detected==60);
    pts+=200'000'000;
    feed(60,repeat);
    assert(cadence.detected==30);
    feed(60,unique);
    feed(30,unique);
    assert(cadence.detected==30);

    for(unsigned fps : {30,60}) {
        XS::Phase phase;
        unsigned accepted=0;
        for(uint64_t i=0;i<600;++i)
            accepted+=phase.take(i*1'000'000'000/60,fps);
        assert(accepted==fps*10);
        assert(phase.take(0,fps)); // new timeline
    }
}
