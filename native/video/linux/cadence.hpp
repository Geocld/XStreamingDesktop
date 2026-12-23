#pragma once
#include <algorithm>
#include <array>
#include <cstdint>

namespace XS {
// Same evidence as the browser cadence probe. The GPU returns a clipped
// spatial mean of adjacent luma differences, including repeated frames.
struct Cadence {
    unsigned detected{};
    uint64_t last{};
    double change{};
    std::array<int,42> votes{};
    unsigned count{}, cursor{}, candidate{}, stable{};
    bool valid{};

    void observe(uint64_t pts, double delta) {
        const uint64_t ns=pts-last;
        last=pts;
        if(!valid || !ns || ns>100'000'000) {
            valid=true;
            count=cursor=candidate=stable=0;
            change=0;
            return;
        }
        const double peak=std::max(delta,change), low=std::min(delta,change);
        change=delta;
        if(peak<0.05 || peak>30 || ns<7'000'000 || ns>45'000'000) return;
        votes[cursor]=ns>26'000'000 ? 0 : low<peak*.24 ? 30 : low>peak*.38 ? 60 : -1;
        cursor=(cursor+1)%votes.size();
        if(count<votes.size()) ++count;
        if(count<24) return;
        auto tally=[&](int v){return std::count(votes.begin(),votes.begin()+count,v);};
        const auto slow=tally(0), fast=count-slow;
        const unsigned next=slow>=.85*count ? 30 : fast<16 ? 0 :
            tally(30)>.68*fast ? 30 : tally(60)>.66*fast ? 60 : 0;
        stable=next==candidate ? stable+1 : 1;
        candidate=next;
        if(candidate && stable>=(detected ? 10u : 4u)) detected=candidate;
    }
};

struct Phase {
    uint64_t next{}, previous{};
    bool take(uint64_t pts, unsigned fps) {
        const uint64_t period=1'000'000'000/fps;
        if(next && pts>=previous && pts+period/4<next) return false;
        if(!next || pts<previous || pts>next+period*3/4) next=pts;
        previous=pts;
        next+=period;
        return true;
    }
};
}
