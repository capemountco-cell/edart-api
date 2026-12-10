import SwiftUI

@main
struct MonemetricsApp: App {
    @UIApplicationDelegateAdaptor(PushDelegate.self) private var push
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .tint(Theme.upText)
                .preferredColorScheme(.dark)
                .task(id: phase) {
                    if phase == .active { await model.autoRefresh() }
                    if phase == .background { BetAlerts.shared.handOff() }
                }
        }
    }
}

struct RootView: View {
    @State private var tab: AppTab = .overview

    var body: some View {
        Group {
            switch tab {
            case .overview: NowView(tab: $tab)
            case .bets: BetsView()
            case .cashOut: CashOutView()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .safeAreaInset(edge: .bottom, spacing: 0) { DockTabBar(selection: $tab) }
        .background(Theme.ground.ignoresSafeArea())
        // The widget's "Slide to raise" link (monemetrics://raise) and its other links open on Now, where the slider is.
        .onOpenURL { _ in tab = .overview }
    }
}
