import SwiftUI

@main
struct MonemetricsApp: App {
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .tint(Theme.ink)
                .preferredColorScheme(.light)
                .task(id: phase) {
                    if phase == .active { await model.autoRefresh() }
                }
        }
    }
}

struct RootView: View {
    @State private var tab: AppTab = .overview

    var body: some View {
        ZStack(alignment: .bottom) {
            Group {
                switch tab {
                case .overview: OverviewView(tab: $tab)
                case .bets: BetsView()
                case .charts: TodayView()
                case .cashOut: CashOutView()
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) { Color.clear.frame(height: 88) }
            PillTabBar(selection: $tab)
                .padding(.horizontal, 16)
                .padding(.bottom, 8)
        }
        .background(Theme.ground.ignoresSafeArea())
    }
}
