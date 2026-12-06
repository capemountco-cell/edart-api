import SwiftUI

@main
struct MonemetricsApp: App {
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .tint(Theme.win)
                .task(id: phase) {
                    if phase == .active { await model.autoRefresh() }
                }
        }
    }
}

struct RootView: View {
    var body: some View {
        TabView {
            TodayView().tabItem { Label("Today", systemImage: "chart.bar.fill") }
            TradesView().tabItem { Label("Trades", systemImage: "list.bullet.rectangle") }
            CashOutView().tabItem { Label("Cash out", systemImage: "dollarsign.circle.fill") }
        }
    }
}
