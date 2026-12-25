package one.nextera.idel.boot;

import io.javelle.core.Boot;
import io.javelle.core.JavelleApp;
import io.javelle.core.JavelleBoot;
import one.nextera.idel.pages.TerminalPage;

/** The desktop app, the VS Code extension and the packaging checks all open {@code /terminal.html}. */
@Boot(order = 10)
public final class RouterBoot implements JavelleBoot {
  @Override
  public void boot(JavelleApp app) {
    app.route("/terminal.html", TerminalPage.class, "MainLayout");
  }
}
