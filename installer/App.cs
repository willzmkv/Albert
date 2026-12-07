using System;
using System.Windows;
using System.Windows.Threading;

namespace AlbertInstaller
{
    /// <summary>
    /// Entry point for the Albert Premiere Pro installer.
    /// Handles silent/elevated CLI modes before initializing WPF.
    /// </summary>
    public static class App
    {
        [STAThread]
        public static int Main(string[] args)
        {
            bool shouldLaunchGui;
            int? cliExitCode = InstallerEngine.TryHandleCliArgs(args, out shouldLaunchGui);
            if (cliExitCode.HasValue)
            {
                return cliExitCode.Value;
            }
            if (!shouldLaunchGui)
            {
                return 0;
            }

            Application app = new Application();
            app.ShutdownMode = ShutdownMode.OnMainWindowClose;
            app.DispatcherUnhandledException += OnDispatcherUnhandledException;

            InstallerWindow window = new InstallerWindow();
            app.MainWindow = window;
            return app.Run(window);
        }

        private static void OnDispatcherUnhandledException(object sender, DispatcherUnhandledExceptionEventArgs e)
        {
            string message = (e != null && e.Exception != null)
                ? e.Exception.Message
                : "Erro inesperado na interface do instalador.";

            MessageBox.Show(
                string.Format("Ocorreu um erro inesperado no instalador do Albert:\n\n{0}", message),
                "Albert — Instalador",
                MessageBoxButton.OK,
                MessageBoxImage.Error);

            if (e != null)
            {
                e.Handled = true;
            }
        }
    }
}
