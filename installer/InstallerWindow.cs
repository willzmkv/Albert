using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Effects;
using System.Windows.Shapes;
using System.Windows.Threading;

namespace AlbertInstaller
{
    /// <summary>
    /// Adobe-inspired WPF installer window for Albert with live Light/Dark theme and EN/PT-BR localization.
    /// </summary>
    public sealed class InstallerWindow : Window
    {
        private enum ActiveView
        {
            Setup,
            Diagnostics
        }

        private enum SetupAction
        {
            Update,
            Repair,
            ControlSurface,
            Uninstall
        }

        private enum OperationKind
        {
            None,
            Install,
            Update,
            Repair,
            Uninstall,
            ControlSurfaceSetup,
            ClosingPremiere
        }

        // Theme Resource Keys
        private const string KeyWindowBarBg = "WindowBarBgBrush";
        private const string KeyWindowBarBorder = "WindowBarBorderBrush";
        private const string KeyHeaderStripBg = "HeaderStripBgBrush";
        private const string KeyWindowCanvas = "WindowCanvasBrush";
        private const string KeyCardSurface = "CardSurfaceBrush";
        private const string KeyCardBorder = "CardBorderBrush";
        private const string KeyDivider = "DividerBrush";
        private const string KeyInputBg = "InputBgBrush";
        private const string KeyInputBorder = "InputBorderBrush";
        private const string KeyInputBorderHover = "InputBorderHoverBrush";
        private const string KeyInputDivider = "InputDividerBrush";
        private const string KeyComboItemHover = "ComboItemHoverBrush";
        private const string KeyPillSurface = "PillSurfaceBrush";
        private const string KeyPillHover = "PillHoverBrush";
        private const string KeyPillPressed = "PillPressedBrush";
        private const string KeyLogConsole = "LogConsoleBrush";
        private const string KeyTextPrimary = "TextPrimaryBrush";
        private const string KeyTextSecondary = "TextSecondaryBrush";
        private const string KeyTextMuted = "TextMutedBrush";
        private const string KeyAccent = "AccentBrush";
        private const string KeyAccentHover = "AccentHoverBrush";
        private const string KeyAccentPressed = "AccentPressedBrush";
        private const string KeyAccentSoft = "AccentSoftBrush";
        private const string KeyDestructiveSolid = "DestructiveSolidBrush";
        private const string KeyDestructiveSolidHover = "DestructiveSolidHoverBrush";
        private const string KeyDestructiveSolidPressed = "DestructiveSolidPressedBrush";
        private const string KeySuccess = "SuccessBrush";
        private const string KeySuccessSoft = "SuccessSoftBrush";
        private const string KeyAmber = "AmberBrush";
        private const string KeyAmberSoft = "AmberSoftBrush";
        private const string KeyDanger = "DangerBrush";
        private const string KeyDangerSoft = "DangerSoftBrush";
        private const string KeyOuterBorder = "OuterBorderBrush";
        private const string KeyCheckBoxBg = "CheckBoxBgBrush";
        private const string KeyCheckBoxBorder = "CheckBoxBorderBrush";
        private const string KeyProgressTrack = "ProgressTrackBrush";
        private const string KeyScrollThumb = "ScrollThumbBrush";
        private const string KeyScrollThumbHover = "ScrollThumbHoverBrush";
        private const string KeyToolTipBg = "ToolTipBgBrush";
        private const string KeyToolTipBorder = "ToolTipBorderBrush";
        private const string KeyChromeHover = "ChromeHoverBrush";
        private const string KeyChromePressed = "ChromePressedBrush";

        private static readonly FontFamily FontUi = new FontFamily("Segoe UI");
        private static readonly FontFamily FontMono = new FontFamily("Consolas");

        // Vector Path Data
        private const string IconSunPath = "M 8,4.5 A 3.5,3.5 0 1 1 7.99,4.5 Z M 8,1.2 L 8,2.5 M 8,13.5 L 8,14.8 M 1.2,8 L 2.5,8 M 13.5,8 L 14.8,8 M 3.2,3.2 L 4.1,4.1 M 11.9,11.9 L 12.8,12.8 M 12.8,3.2 L 11.9,4.1 M 4.1,11.9 L 3.2,12.8";
        private const string IconMoonPath = "M 12.5,9.8 A 5.2,5.2 0 0 1 6.2,3.5 A 5.5,5.5 0 1 0 12.5,9.8 Z";
        private const string IconMinimizePath = "M 2,7 L 12,7";
        private const string IconClosePath = "M 2.5,2.5 L 11.5,11.5 M 11.5,2.5 L 2.5,11.5";
        private const string IconFolderPath = "M 1.5,3.5 L 6,3.5 L 7.5,5 L 14.5,5 L 14.5,12.5 L 1.5,12.5 Z";
        private const string IconCheckLargePath = "M 4,10.5 L 8.5,15 L 16.5,6";
        private const string IconWarnLargePath = "M 10,3 L 17.5,16.5 L 2.5,16.5 Z M 10,8 L 10,12 M 10,14.2 L 10,14.5";
        private const string IconAlertLargePath = "M 5.5,5.5 L 14.5,14.5 M 14.5,5.5 L 5.5,14.5";

        // Styles
        private readonly Style _adobePrimaryBtnStyle;
        private readonly Style _adobeDangerBtnStyle;
        private readonly Style _adobeSecondaryBtnStyle;
        private readonly Style _headerLinkBtnStyle;
        private readonly Style _inlineLinkBtnStyle;
        private readonly Style _chromeUtilityBtnStyle;
        private readonly Style _chromeCloseBtnStyle;
        private readonly Style _splitFolderBtnStyle;
        private readonly Style _adobeComboBoxStyle;
        private readonly Style _adobeComboItemStyle;
        private readonly Style _adobeCheckBoxStyle;
        private readonly Style _adobeProgressBarStyle;
        private readonly Style _slimScrollBarStyle;
        private readonly Style _themeToolTipStyle;

        // State
        private bool _isLightTheme;
        private string _selectedLanguage = "en";
        private bool _userChangedLanguage;
        private bool _userChangedAction;
        private ActiveView _activeView = ActiveView.Setup;
        private SetupAction _selectedAction = SetupAction.Update;
        private OperationKind _activeOperation = OperationKind.None;
        private EnvironmentStatus _envStatus;
        private InstallResult _lastResult;
        private bool _isInspecting;
        private bool _isRunning;
        private bool _isClosingPremiere;
        private bool _isFinished;
        private bool _isClosed;
        private bool _suppressUiEvents;
        private double _currentProgress;
        private int _logLineCount;
        private string _lastStepTitle;
        private string _lastStepDetail;

        // Chrome & Shadows
        private DropShadowEffect _windowShadow;
        private DropShadowEffect _tileShadow;
        private Grid _clippedRoot;
        private TextBlock _txtWindowTitle;
        private Button _btnThemeToggle;
        private Path _iconThemeToggle;
        private Button _btnMinimize;
        private Button _btnClose;

        // Adobe Dark Header Strip
        private TextBlock _txtBannerTitle;
        private TextBlock _txtBannerSubtitle;
        private Button _btnHeaderNav;

        // Views
        private ScrollViewer _viewSetup;
        private ScrollViewer _viewDiagnostics;

        // Setup View: Hero
        private TextBlock _txtProductHeadline;
        private TextBlock _txtMetaSummary;
        private StackPanel _statusBadgePanel;
        private Ellipse _statusDot;
        private TextBlock _txtStatusBadge;

        // Setup View: Options Column (318px)
        private StackPanel _optionsColumn;
        private TextBlock _txtOptionsTitle;
        private TextBlock _lblLanguage;
        private Button _btnApplyLanguage;
        private ComboBox _cmbLanguage;
        private ComboBoxItem _itemLangEn;
        private ComboBoxItem _itemLangPt;

        private TextBlock _lblLocation;
        private TextBlock _txtLocationValue;
        private Button _btnLocationInspect;

        private StackPanel _actionFieldPanel;
        private TextBlock _lblAction;
        private ComboBox _cmbAction;
        private ComboBoxItem _itemActionUpdate;
        private ComboBoxItem _itemActionRepair;
        private ComboBoxItem _itemActionCs;
        private ComboBoxItem _itemActionUninstall;
        private CheckBox _chkRemoveUserData;

        private Grid _premiereOpenRow;
        private CheckBox _chkClosePremiere;
        private Button _btnClosePremiereNow;

        private TextBlock _txtComponentSummary;
        private Button _btnContinue;

        // Setup View: Progress & Completion Panels (318px)
        private StackPanel _progressPanel;
        private TextBlock _txtProgressTitle;
        private ProgressBar _progressBar;
        private TextBlock _txtProgressDetail;
        private TextBlock _txtProgressPercent;

        private StackPanel _completionPanel;
        private Border _completionBadge;
        private Path _completionIcon;
        private TextBlock _txtCompletionTitle;
        private TextBlock _txtCompletionSummary;
        private Button _btnDone;
        private Button _btnBackToOptions;
        private Button _btnViewLogs;

        // Diagnostics View
        private DiagRow _diagPremiere;
        private DiagRow _diagCep;
        private DiagRow _diagUxp;
        private DiagRow _diagControlSurface;
        private DiagRow _diagDebugCep;
        private DiagRow _diagFfmpeg;
        private DiagRow _diagUserData;
        private DiagRow _diagLanguage;
        private Button _btnDiagRefresh;
        private Button _btnDiagOpenLogs;
        private TextBlock _txtLogCount;
        private TextBox _txtLogs;
        private Button _btnDiagBack;

        public InstallerWindow()
        {
            _isLightTheme = DetectPreferredLightTheme();

            InitializeThemeResources();

            _adobePrimaryBtnStyle = ParseStyle(BuildAdobePrimaryBtnStyleXaml());
            _adobeDangerBtnStyle = ParseStyle(BuildAdobeDangerBtnStyleXaml());
            _adobeSecondaryBtnStyle = ParseStyle(BuildAdobeSecondaryBtnStyleXaml());
            _headerLinkBtnStyle = ParseStyle(BuildHeaderLinkBtnStyleXaml());
            _inlineLinkBtnStyle = ParseStyle(BuildInlineLinkBtnStyleXaml());
            _chromeUtilityBtnStyle = ParseStyle(BuildChromeUtilityBtnStyleXaml());
            _chromeCloseBtnStyle = ParseStyle(BuildChromeCloseBtnStyleXaml());
            _splitFolderBtnStyle = ParseStyle(BuildSplitFolderBtnStyleXaml());
            _adobeComboBoxStyle = ParseStyle(BuildAdobeComboBoxStyleXaml());
            _adobeComboItemStyle = ParseStyle(BuildAdobeComboItemStyleXaml());
            _adobeCheckBoxStyle = ParseStyle(BuildAdobeCheckBoxStyleXaml());
            _adobeProgressBarStyle = ParseStyle(BuildAdobeProgressBarStyleXaml());
            _slimScrollBarStyle = ParseStyle(BuildSlimScrollBarStyleXaml());
            _themeToolTipStyle = ParseStyle(BuildThemeToolTipStyleXaml());

            Resources.Add(typeof(ScrollBar), _slimScrollBarStyle);
            Resources.Add(typeof(ToolTip), _themeToolTipStyle);
            Resources.Add(typeof(ComboBoxItem), _adobeComboItemStyle);

            ConfigureWindow();
            BuildVisualTree();
            ApplyTheme(_isLightTheme);
            ApplyLocalization();
            UpdateSetupView();

            Loaded += OnWindowLoaded;
            Closing += OnWindowClosing;
            Closed += OnWindowClosed;
            PreviewKeyDown += OnWindowPreviewKeyDown;
        }

        private void ConfigureWindow()
        {
            Title = "Albert Installer";
            WindowStyle = WindowStyle.None;
            AllowsTransparency = true;
            Background = Brushes.Transparent;
            ResizeMode = ResizeMode.CanMinimize;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            Width = 460;
            MinHeight = 575;
            SizeToContent = SizeToContent.Height;
            MaxHeight = Math.Min(700, Math.Max(575, SystemParameters.WorkArea.Height - 20));
            FontFamily = FontUi;
            SetResourceReference(ForegroundProperty, KeyTextPrimary);
            UseLayoutRounding = true;
            SnapsToDevicePixels = true;
            TextOptions.SetTextFormattingMode(this, TextFormattingMode.Display);
        }

        private void BuildVisualTree()
        {
            _windowShadow = new DropShadowEffect
            {
                Color = Colors.Black,
                BlurRadius = 20,
                ShadowDepth = 4,
                Opacity = _isLightTheme ? 0.14 : 0.34
            };

            Border outerFrame = new Border();
            outerFrame.Margin = new Thickness(10);
            outerFrame.CornerRadius = new CornerRadius(8);
            outerFrame.BorderThickness = new Thickness(1);
            outerFrame.SetResourceReference(Border.BackgroundProperty, KeyWindowCanvas);
            outerFrame.SetResourceReference(Border.BorderBrushProperty, KeyOuterBorder);
            outerFrame.Effect = _windowShadow;

            _clippedRoot = new Grid();
            _clippedRoot.SizeChanged += OnClippedRootSizeChanged;
            _clippedRoot.RowDefinitions.Add(new RowDefinition { Height = new GridLength(32) });
            _clippedRoot.RowDefinitions.Add(new RowDefinition { Height = new GridLength(56) });
            _clippedRoot.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

            UIElement osBar = BuildWindowBar();
            Grid.SetRow(osBar, 0);
            _clippedRoot.Children.Add(osBar);

            UIElement adobeBanner = BuildAdobeHeaderStrip();
            Grid.SetRow(adobeBanner, 1);
            _clippedRoot.Children.Add(adobeBanner);

            _viewSetup = BuildSetupView();
            Grid.SetRow(_viewSetup, 2);
            _clippedRoot.Children.Add(_viewSetup);

            _viewDiagnostics = BuildDiagnosticsView();
            _viewDiagnostics.Visibility = Visibility.Collapsed;
            Grid.SetRow(_viewDiagnostics, 2);
            _clippedRoot.Children.Add(_viewDiagnostics);

            outerFrame.Child = _clippedRoot;
            Content = outerFrame;
        }

        private void OnClippedRootSizeChanged(object sender, SizeChangedEventArgs e)
        {
            if (e.NewSize.Width > 0 && e.NewSize.Height > 0)
            {
                _clippedRoot.Clip = new RectangleGeometry(
                    new Rect(0, 0, e.NewSize.Width, e.NewSize.Height),
                    7,
                    7);
            }
        }

        private UIElement BuildWindowBar()
        {
            Border bar = new Border();
            bar.Height = 32;
            bar.BorderThickness = new Thickness(0, 0, 0, 1);
            bar.SetResourceReference(Border.BackgroundProperty, KeyWindowBarBg);
            bar.SetResourceReference(Border.BorderBrushProperty, KeyWindowBarBorder);
            bar.MouseLeftButtonDown += OnHeaderMouseLeftButtonDown;

            Grid grid = new Grid();

            _txtWindowTitle = new TextBlock();
            _txtWindowTitle.FontSize = 11.5;
            _txtWindowTitle.FontWeight = FontWeights.Medium;
            _txtWindowTitle.HorizontalAlignment = HorizontalAlignment.Center;
            _txtWindowTitle.VerticalAlignment = VerticalAlignment.Center;
            _txtWindowTitle.IsHitTestVisible = false;
            _txtWindowTitle.SetResourceReference(TextBlock.ForegroundProperty, KeyTextPrimary);
            grid.Children.Add(_txtWindowTitle);

            StackPanel controls = new StackPanel();
            controls.Orientation = Orientation.Horizontal;
            controls.HorizontalAlignment = HorizontalAlignment.Right;
            controls.VerticalAlignment = VerticalAlignment.Center;
            controls.Margin = new Thickness(0, 0, 6, 0);

            _btnThemeToggle = new Button();
            _btnThemeToggle.Style = _chromeUtilityBtnStyle;
            _iconThemeToggle = CreateStrokeIcon(_isLightTheme ? IconMoonPath : IconSunPath, KeyTextSecondary, 12, 12, 1.4);
            _btnThemeToggle.Content = _iconThemeToggle;
            _btnThemeToggle.Click += OnThemeToggleClick;
            controls.Children.Add(_btnThemeToggle);

            _btnMinimize = new Button();
            _btnMinimize.Style = _chromeUtilityBtnStyle;
            _btnMinimize.Margin = new Thickness(2, 0, 0, 0);
            _btnMinimize.Content = CreateStrokeIcon(IconMinimizePath, KeyTextSecondary, 10, 10, 1.35);
            _btnMinimize.Click += delegate { WindowState = WindowState.Minimized; };
            controls.Children.Add(_btnMinimize);

            _btnClose = new Button();
            _btnClose.Style = _chromeCloseBtnStyle;
            _btnClose.Margin = new Thickness(2, 0, 0, 0);
            _btnClose.Click += OnCloseButtonClick;
            controls.Children.Add(_btnClose);

            grid.Children.Add(controls);
            bar.Child = grid;
            return bar;
        }

        private UIElement BuildAdobeHeaderStrip()
        {
            Border strip = new Border();
            strip.Height = 56;
            strip.SetResourceReference(Border.BackgroundProperty, KeyHeaderStripBg);
            strip.MouseLeftButtonDown += OnHeaderMouseLeftButtonDown;

            Grid grid = new Grid();
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            StackPanel leftTitles = new StackPanel();
            leftTitles.Margin = new Thickness(24, 0, 12, 0);
            leftTitles.VerticalAlignment = VerticalAlignment.Center;

            _txtBannerTitle = new TextBlock();
            _txtBannerTitle.FontSize = 15.5;
            _txtBannerTitle.FontWeight = FontWeights.SemiBold;
            _txtBannerTitle.Foreground = Brushes.White;
            leftTitles.Children.Add(_txtBannerTitle);

            _txtBannerSubtitle = new TextBlock();
            _txtBannerSubtitle.FontSize = 10;
            _txtBannerSubtitle.FontWeight = FontWeights.SemiBold;
            _txtBannerSubtitle.Foreground = CreateFrozenBrush("#9D9DA7");
            _txtBannerSubtitle.Margin = new Thickness(0, 2, 0, 0);
            leftTitles.Children.Add(_txtBannerSubtitle);

            Grid.SetColumn(leftTitles, 0);
            grid.Children.Add(leftTitles);

            _btnHeaderNav = new Button();
            _btnHeaderNav.Style = _headerLinkBtnStyle;
            _btnHeaderNav.Margin = new Thickness(0, 0, 18, 0);
            _btnHeaderNav.VerticalAlignment = VerticalAlignment.Center;
            _btnHeaderNav.Click += OnHeaderNavClick;
            Grid.SetColumn(_btnHeaderNav, 1);
            grid.Children.Add(_btnHeaderNav);

            strip.Child = grid;
            return strip;
        }

        private ScrollViewer BuildSetupView()
        {
            ScrollViewer scroll = new ScrollViewer();
            scroll.VerticalScrollBarVisibility = ScrollBarVisibility.Auto;
            scroll.HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled;
            scroll.SetResourceReference(Control.BackgroundProperty, KeyWindowCanvas);

            StackPanel root = new StackPanel();
            root.HorizontalAlignment = HorizontalAlignment.Center;
            root.Width = 380;

            // Centered 74x74 Midnight Navy Squircle App Tile
            _tileShadow = new DropShadowEffect
            {
                Color = Colors.Black,
                BlurRadius = 14,
                ShadowDepth = 3,
                Opacity = _isLightTheme ? 0.16 : 0.36
            };

            Border appTile = new Border();
            appTile.Width = 74;
            appTile.Height = 74;
            appTile.CornerRadius = new CornerRadius(16);
            appTile.BorderThickness = new Thickness(1.5);
            appTile.Background = CreateFrozenBrush("#0A1628");
            appTile.BorderBrush = CreateFrozenBrush("#235EC4");
            appTile.Margin = new Thickness(0, 28, 0, 14);
            appTile.HorizontalAlignment = HorizontalAlignment.Center;
            appTile.Effect = _tileShadow;
            appTile.Child = BuildAlbertLogoVector(42, 35);
            root.Children.Add(appTile);

            // Product Headline
            _txtProductHeadline = new TextBlock();
            _txtProductHeadline.FontSize = 22;
            _txtProductHeadline.FontWeight = FontWeights.Light;
            _txtProductHeadline.HorizontalAlignment = HorizontalAlignment.Center;
            _txtProductHeadline.TextAlignment = TextAlignment.Center;
            _txtProductHeadline.Margin = new Thickness(0, 0, 0, 4);
            _txtProductHeadline.SetResourceReference(TextBlock.ForegroundProperty, KeyTextPrimary);
            root.Children.Add(_txtProductHeadline);

            // Meta Subtitle + Quiet Status Dot
            StackPanel metaLine = new StackPanel();
            metaLine.Orientation = Orientation.Horizontal;
            metaLine.HorizontalAlignment = HorizontalAlignment.Center;
            metaLine.Margin = new Thickness(0, 0, 0, 22);

            _txtMetaSummary = new TextBlock();
            _txtMetaSummary.FontSize = 11.5;
            _txtMetaSummary.VerticalAlignment = VerticalAlignment.Center;
            _txtMetaSummary.SetResourceReference(TextBlock.ForegroundProperty, KeyTextSecondary);
            metaLine.Children.Add(_txtMetaSummary);

            _statusBadgePanel = new StackPanel();
            _statusBadgePanel.Orientation = Orientation.Horizontal;
            _statusBadgePanel.VerticalAlignment = VerticalAlignment.Center;
            _statusBadgePanel.Margin = new Thickness(6, 0, 0, 0);
            _statusBadgePanel.Visibility = Visibility.Collapsed;

            TextBlock dotSep = new TextBlock();
            dotSep.Text = "\u00B7";
            dotSep.FontSize = 11.5;
            dotSep.Margin = new Thickness(0, 0, 6, 0);
            dotSep.SetResourceReference(TextBlock.ForegroundProperty, KeyTextSecondary);
            _statusBadgePanel.Children.Add(dotSep);

            _statusDot = new Ellipse();
            _statusDot.Width = 6;
            _statusDot.Height = 6;
            _statusDot.VerticalAlignment = VerticalAlignment.Center;
            _statusDot.Margin = new Thickness(0, 1, 5, 0);
            _statusBadgePanel.Children.Add(_statusDot);

            _txtStatusBadge = new TextBlock();
            _txtStatusBadge.FontSize = 11.5;
            _txtStatusBadge.FontWeight = FontWeights.Medium;
            _txtStatusBadge.VerticalAlignment = VerticalAlignment.Center;
            _statusBadgePanel.Children.Add(_txtStatusBadge);

            metaLine.Children.Add(_statusBadgePanel);
            root.Children.Add(metaLine);

            // Narrow Centered Form Column (318px)
            _optionsColumn = new StackPanel();
            _optionsColumn.Width = 318;
            _optionsColumn.HorizontalAlignment = HorizontalAlignment.Center;

            _txtOptionsTitle = new TextBlock();
            _txtOptionsTitle.FontSize = 14.5;
            _txtOptionsTitle.FontWeight = FontWeights.SemiBold;
            _txtOptionsTitle.HorizontalAlignment = HorizontalAlignment.Center;
            _txtOptionsTitle.Margin = new Thickness(0, 0, 0, 14);
            _txtOptionsTitle.SetResourceReference(TextBlock.ForegroundProperty, KeyTextPrimary);
            _optionsColumn.Children.Add(_txtOptionsTitle);

            // Field 1: Language
            Grid langHeader = new Grid();
            _lblLanguage = new TextBlock();
            _lblLanguage.FontSize = 11.5;
            _lblLanguage.FontWeight = FontWeights.SemiBold;
            _lblLanguage.HorizontalAlignment = HorizontalAlignment.Left;
            _lblLanguage.VerticalAlignment = VerticalAlignment.Center;
            _lblLanguage.SetResourceReference(TextBlock.ForegroundProperty, KeyTextPrimary);
            langHeader.Children.Add(_lblLanguage);

            _btnApplyLanguage = new Button();
            _btnApplyLanguage.Style = _inlineLinkBtnStyle;
            _btnApplyLanguage.HorizontalAlignment = HorizontalAlignment.Right;
            _btnApplyLanguage.VerticalAlignment = VerticalAlignment.Center;
            _btnApplyLanguage.Visibility = Visibility.Collapsed;
            _btnApplyLanguage.Click += OnApplyLanguageClick;
            langHeader.Children.Add(_btnApplyLanguage);
            _optionsColumn.Children.Add(langHeader);

            _cmbLanguage = new ComboBox();
            _cmbLanguage.Style = _adobeComboBoxStyle;
            _cmbLanguage.Height = 34;
            _cmbLanguage.Margin = new Thickness(0, 5, 0, 0);
            _itemLangEn = new ComboBoxItem { Content = "English (US)", Tag = "en" };
            _itemLangPt = new ComboBoxItem { Content = "Portugu\u00EAs (Brasil)", Tag = "pt-BR" };
            _cmbLanguage.Items.Add(_itemLangEn);
            _cmbLanguage.Items.Add(_itemLangPt);
            _cmbLanguage.SelectedIndex = 0;
            _cmbLanguage.SelectionChanged += OnLanguageSelectionChanged;
            _optionsColumn.Children.Add(_cmbLanguage);

            // Field 2: Location (Split Row)
            _lblLocation = new TextBlock();
            _lblLocation.FontSize = 11.5;
            _lblLocation.FontWeight = FontWeights.SemiBold;
            _lblLocation.Margin = new Thickness(0, 12, 0, 5);
            _lblLocation.SetResourceReference(TextBlock.ForegroundProperty, KeyTextPrimary);
            _optionsColumn.Children.Add(_lblLocation);

            Border locationBox = new Border();
            locationBox.Height = 34;
            locationBox.CornerRadius = new CornerRadius(3);
            locationBox.BorderThickness = new Thickness(1);
            locationBox.SetResourceReference(Border.BackgroundProperty, KeyInputBg);
            locationBox.SetResourceReference(Border.BorderBrushProperty, KeyInputBorder);

            Grid locationGrid = new Grid();
            locationGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            locationGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1) });
            locationGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(34) });

            _txtLocationValue = new TextBlock();
            _txtLocationValue.FontSize = 12;
            _txtLocationValue.VerticalAlignment = VerticalAlignment.Center;
            _txtLocationValue.Margin = new Thickness(11, 0, 8, 0);
            _txtLocationValue.TextTrimming = TextTrimming.CharacterEllipsis;
            _txtLocationValue.SetResourceReference(TextBlock.ForegroundProperty, KeyTextPrimary);
            Grid.SetColumn(_txtLocationValue, 0);
            locationGrid.Children.Add(_txtLocationValue);

            Border locationDivider = new Border();
            locationDivider.SetResourceReference(Border.BackgroundProperty, KeyInputDivider);
            Grid.SetColumn(locationDivider, 1);
            locationGrid.Children.Add(locationDivider);

            _btnLocationInspect = new Button();
            _btnLocationInspect.Style = _splitFolderBtnStyle;
            _btnLocationInspect.Content = CreateStrokeIcon(IconFolderPath, KeyTextSecondary, 14, 14, 1.35);
            _btnLocationInspect.Click += delegate { SwitchView(ActiveView.Diagnostics); };
            Grid.SetColumn(_btnLocationInspect, 2);
            locationGrid.Children.Add(_btnLocationInspect);

            locationBox.Child = locationGrid;
            _optionsColumn.Children.Add(locationBox);

            // Field 3: Action (Only visible when Albert is already installed)
            _actionFieldPanel = new StackPanel();
            _actionFieldPanel.Visibility = Visibility.Collapsed;

            _lblAction = new TextBlock();
            _lblAction.FontSize = 11.5;
            _lblAction.FontWeight = FontWeights.SemiBold;
            _lblAction.Margin = new Thickness(0, 12, 0, 5);
            _lblAction.SetResourceReference(TextBlock.ForegroundProperty, KeyTextPrimary);
            _actionFieldPanel.Children.Add(_lblAction);

            _cmbAction = new ComboBox();
            _cmbAction.Style = _adobeComboBoxStyle;
            _cmbAction.Height = 34;
            _itemActionUpdate = new ComboBoxItem { Tag = SetupAction.Update };
            _itemActionRepair = new ComboBoxItem { Tag = SetupAction.Repair };
            _itemActionCs = new ComboBoxItem { Tag = SetupAction.ControlSurface };
            _itemActionUninstall = new ComboBoxItem { Tag = SetupAction.Uninstall };
            _cmbAction.Items.Add(_itemActionUpdate);
            _cmbAction.Items.Add(_itemActionRepair);
            _cmbAction.Items.Add(_itemActionCs);
            _cmbAction.Items.Add(_itemActionUninstall);
            _cmbAction.SelectedIndex = 0;
            _cmbAction.SelectionChanged += OnActionSelectionChanged;
            _actionFieldPanel.Children.Add(_cmbAction);

            _chkRemoveUserData = new CheckBox();
            _chkRemoveUserData.Style = _adobeCheckBoxStyle;
            _chkRemoveUserData.IsChecked = false;
            _chkRemoveUserData.Margin = new Thickness(0, 10, 0, 0);
            _chkRemoveUserData.Visibility = Visibility.Collapsed;
            _actionFieldPanel.Children.Add(_chkRemoveUserData);

            _optionsColumn.Children.Add(_actionFieldPanel);

            // Conditional Premiere Open Row
            _premiereOpenRow = new Grid();
            _premiereOpenRow.Margin = new Thickness(0, 11, 0, 0);
            _premiereOpenRow.Visibility = Visibility.Collapsed;
            _premiereOpenRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            _premiereOpenRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            _chkClosePremiere = new CheckBox();
            _chkClosePremiere.Style = _adobeCheckBoxStyle;
            _chkClosePremiere.IsChecked = true;
            _chkClosePremiere.VerticalAlignment = VerticalAlignment.Center;
            Grid.SetColumn(_chkClosePremiere, 0);
            _premiereOpenRow.Children.Add(_chkClosePremiere);

            _btnClosePremiereNow = new Button();
            _btnClosePremiereNow.Style = _inlineLinkBtnStyle;
            _btnClosePremiereNow.Margin = new Thickness(8, 0, 0, 0);
            _btnClosePremiereNow.VerticalAlignment = VerticalAlignment.Center;
            _btnClosePremiereNow.Click += OnClosePremiereNowClick;
            Grid.SetColumn(_btnClosePremiereNow, 1);
            _premiereOpenRow.Children.Add(_btnClosePremiereNow);

            _optionsColumn.Children.Add(_premiereOpenRow);

            // Quiet 1-line Component Summary
            _txtComponentSummary = new TextBlock();
            _txtComponentSummary.FontSize = 11;
            _txtComponentSummary.TextAlignment = TextAlignment.Center;
            _txtComponentSummary.TextWrapping = TextWrapping.Wrap;
            _txtComponentSummary.Margin = new Thickness(0, 10, 0, 0);
            _txtComponentSummary.SetResourceReference(TextBlock.ForegroundProperty, KeyTextMuted);
            _optionsColumn.Children.Add(_txtComponentSummary);

            // Centered Primary CTA
            _btnContinue = new Button();
            _btnContinue.Style = _adobePrimaryBtnStyle;
            _btnContinue.HorizontalAlignment = HorizontalAlignment.Center;
            _btnContinue.Margin = new Thickness(0, 20, 0, 28);
            _btnContinue.Click += OnContinueClick;
            _optionsColumn.Children.Add(_btnContinue);

            root.Children.Add(_optionsColumn);

            // Progress State Panel (318px)
            _progressPanel = new StackPanel();
            _progressPanel.Width = 318;
            _progressPanel.HorizontalAlignment = HorizontalAlignment.Center;
            _progressPanel.Visibility = Visibility.Collapsed;
            _progressPanel.Margin = new Thickness(0, 8, 0, 32);

            _txtProgressTitle = new TextBlock();
            _txtProgressTitle.FontSize = 13.5;
            _txtProgressTitle.FontWeight = FontWeights.SemiBold;
            _txtProgressTitle.HorizontalAlignment = HorizontalAlignment.Center;
            _txtProgressTitle.TextAlignment = TextAlignment.Center;
            _txtProgressTitle.TextWrapping = TextWrapping.Wrap;
            _txtProgressTitle.Margin = new Thickness(0, 0, 0, 16);
            _txtProgressTitle.SetResourceReference(TextBlock.ForegroundProperty, KeyTextPrimary);
            _progressPanel.Children.Add(_txtProgressTitle);

            _progressBar = new ProgressBar();
            _progressBar.Style = _adobeProgressBarStyle;
            _progressBar.Height = 6;
            _progressBar.Minimum = 0;
            _progressBar.Maximum = 100;
            _progressBar.Value = 0;
            _progressBar.SetResourceReference(Control.ForegroundProperty, KeyAccent);
            _progressPanel.Children.Add(_progressBar);

            Grid progressMeta = new Grid();
            progressMeta.Margin = new Thickness(0, 10, 0, 0);

            _txtProgressDetail = new TextBlock();
            _txtProgressDetail.FontSize = 11.5;
            _txtProgressDetail.HorizontalAlignment = HorizontalAlignment.Left;
            _txtProgressDetail.Margin = new Thickness(0, 0, 44, 0);
            _txtProgressDetail.TextTrimming = TextTrimming.CharacterEllipsis;
            _txtProgressDetail.SetResourceReference(TextBlock.ForegroundProperty, KeyTextMuted);
            progressMeta.Children.Add(_txtProgressDetail);

            _txtProgressPercent = new TextBlock();
            _txtProgressPercent.FontSize = 11.5;
            _txtProgressPercent.FontWeight = FontWeights.SemiBold;
            _txtProgressPercent.HorizontalAlignment = HorizontalAlignment.Right;
            _txtProgressPercent.SetResourceReference(TextBlock.ForegroundProperty, KeyTextSecondary);
            progressMeta.Children.Add(_txtProgressPercent);

            _progressPanel.Children.Add(progressMeta);
            root.Children.Add(_progressPanel);

            // Completion State Panel (318px)
            _completionPanel = new StackPanel();
            _completionPanel.Width = 318;
            _completionPanel.HorizontalAlignment = HorizontalAlignment.Center;
            _completionPanel.Visibility = Visibility.Collapsed;
            _completionPanel.Margin = new Thickness(0, 4, 0, 28);

            _completionBadge = new Border();
            _completionBadge.Width = 44;
            _completionBadge.Height = 44;
            _completionBadge.CornerRadius = new CornerRadius(22);
            _completionBadge.HorizontalAlignment = HorizontalAlignment.Center;
            _completionBadge.Margin = new Thickness(0, 0, 0, 12);

            _completionIcon = CreateStrokeIcon(IconCheckLargePath, KeySuccess, 20, 20, 2.2);
            _completionBadge.Child = _completionIcon;
            _completionPanel.Children.Add(_completionBadge);

            _txtCompletionTitle = new TextBlock();
            _txtCompletionTitle.FontSize = 14.5;
            _txtCompletionTitle.FontWeight = FontWeights.SemiBold;
            _txtCompletionTitle.HorizontalAlignment = HorizontalAlignment.Center;
            _txtCompletionTitle.TextAlignment = TextAlignment.Center;
            _txtCompletionTitle.TextWrapping = TextWrapping.Wrap;
            _txtCompletionTitle.Margin = new Thickness(0, 0, 0, 6);
            _txtCompletionTitle.SetResourceReference(TextBlock.ForegroundProperty, KeyTextPrimary);
            _completionPanel.Children.Add(_txtCompletionTitle);

            _txtCompletionSummary = new TextBlock();
            _txtCompletionSummary.FontSize = 12;
            _txtCompletionSummary.HorizontalAlignment = HorizontalAlignment.Center;
            _txtCompletionSummary.TextAlignment = TextAlignment.Center;
            _txtCompletionSummary.TextWrapping = TextWrapping.Wrap;
            _txtCompletionSummary.Margin = new Thickness(0, 0, 0, 18);
            _txtCompletionSummary.SetResourceReference(TextBlock.ForegroundProperty, KeyTextSecondary);
            _completionPanel.Children.Add(_txtCompletionSummary);

            _btnDone = new Button();
            _btnDone.Style = _adobePrimaryBtnStyle;
            _btnDone.HorizontalAlignment = HorizontalAlignment.Center;
            _btnDone.Click += OnDoneClick;
            _completionPanel.Children.Add(_btnDone);

            StackPanel completionLinks = new StackPanel();
            completionLinks.Orientation = Orientation.Horizontal;
            completionLinks.HorizontalAlignment = HorizontalAlignment.Center;
            completionLinks.Margin = new Thickness(0, 12, 0, 0);

            _btnBackToOptions = new Button();
            _btnBackToOptions.Style = _inlineLinkBtnStyle;
            _btnBackToOptions.Click += OnBackToOptionsClick;
            completionLinks.Children.Add(_btnBackToOptions);

            TextBlock linkDot = new TextBlock();
            linkDot.Text = " \u00B7 ";
            linkDot.FontSize = 11.5;
            linkDot.Margin = new Thickness(4, 0, 4, 0);
            linkDot.VerticalAlignment = VerticalAlignment.Center;
            linkDot.SetResourceReference(TextBlock.ForegroundProperty, KeyTextMuted);
            completionLinks.Children.Add(linkDot);

            _btnViewLogs = new Button();
            _btnViewLogs.Style = _inlineLinkBtnStyle;
            _btnViewLogs.Click += delegate { SwitchView(ActiveView.Diagnostics); };
            completionLinks.Children.Add(_btnViewLogs);

            _completionPanel.Children.Add(completionLinks);
            root.Children.Add(_completionPanel);

            scroll.Content = root;
            return scroll;
        }

        private ScrollViewer BuildDiagnosticsView()
        {
            ScrollViewer scroll = new ScrollViewer();
            scroll.VerticalScrollBarVisibility = ScrollBarVisibility.Auto;
            scroll.HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled;
            scroll.SetResourceReference(Control.BackgroundProperty, KeyWindowCanvas);

            StackPanel root = new StackPanel();
            root.Margin = new Thickness(20, 18, 20, 20);

            // Elevated Diagnostics Table Card
            Border tableCard = new Border();
            tableCard.CornerRadius = new CornerRadius(6);
            tableCard.BorderThickness = new Thickness(1);
            tableCard.SetResourceReference(Border.BackgroundProperty, KeyCardSurface);
            tableCard.SetResourceReference(Border.BorderBrushProperty, KeyCardBorder);

            StackPanel rowsStack = new StackPanel();
            _diagPremiere = AddDiagRow(rowsStack, false, false);
            _diagCep = AddDiagRow(rowsStack, true, true);
            _diagUxp = AddDiagRow(rowsStack, true, true);
            _diagControlSurface = AddDiagRow(rowsStack, true, true);
            _diagDebugCep = AddDiagRow(rowsStack, false, true);
            _diagFfmpeg = AddDiagRow(rowsStack, true, true);
            _diagUserData = AddDiagRow(rowsStack, true, true);
            _diagLanguage = AddDiagRow(rowsStack, true, true);

            tableCard.Child = rowsStack;
            root.Children.Add(tableCard);

            // Action Toolbar
            Grid toolbar = new Grid();
            toolbar.Margin = new Thickness(0, 14, 0, 8);

            StackPanel leftBtns = new StackPanel();
            leftBtns.Orientation = Orientation.Horizontal;
            leftBtns.HorizontalAlignment = HorizontalAlignment.Left;

            _btnDiagRefresh = new Button();
            _btnDiagRefresh.Style = _adobeSecondaryBtnStyle;
            _btnDiagRefresh.Click += delegate { RefreshEnvironmentAsync(); };
            leftBtns.Children.Add(_btnDiagRefresh);

            _btnDiagOpenLogs = new Button();
            _btnDiagOpenLogs.Style = _adobeSecondaryBtnStyle;
            _btnDiagOpenLogs.Margin = new Thickness(8, 0, 0, 0);
            _btnDiagOpenLogs.Click += OnOpenLogsFolderClick;
            leftBtns.Children.Add(_btnDiagOpenLogs);

            toolbar.Children.Add(leftBtns);

            _txtLogCount = new TextBlock();
            _txtLogCount.FontSize = 11;
            _txtLogCount.HorizontalAlignment = HorizontalAlignment.Right;
            _txtLogCount.VerticalAlignment = VerticalAlignment.Center;
            _txtLogCount.SetResourceReference(TextBlock.ForegroundProperty, KeyTextMuted);
            toolbar.Children.Add(_txtLogCount);

            root.Children.Add(toolbar);

            // Monospace Log Viewer
            Border logBox = new Border();
            logBox.CornerRadius = new CornerRadius(4);
            logBox.BorderThickness = new Thickness(1);
            logBox.Padding = new Thickness(10, 8, 10, 8);
            logBox.SetResourceReference(Border.BackgroundProperty, KeyLogConsole);
            logBox.SetResourceReference(Border.BorderBrushProperty, KeyCardBorder);

            _txtLogs = new TextBox();
            _txtLogs.IsReadOnly = true;
            _txtLogs.Background = Brushes.Transparent;
            _txtLogs.BorderThickness = new Thickness(0);
            _txtLogs.FontFamily = FontMono;
            _txtLogs.FontSize = 10.5;
            _txtLogs.Height = 140;
            _txtLogs.VerticalScrollBarVisibility = ScrollBarVisibility.Auto;
            _txtLogs.HorizontalScrollBarVisibility = ScrollBarVisibility.Auto;
            _txtLogs.TextWrapping = TextWrapping.NoWrap;
            _txtLogs.AcceptsReturn = true;
            _txtLogs.SetResourceReference(TextBox.ForegroundProperty, KeyTextSecondary);
            logBox.Child = _txtLogs;
            root.Children.Add(logBox);

            // Bottom Back Button
            _btnDiagBack = new Button();
            _btnDiagBack.Style = _adobeSecondaryBtnStyle;
            _btnDiagBack.HorizontalAlignment = HorizontalAlignment.Left;
            _btnDiagBack.Margin = new Thickness(0, 14, 0, 0);
            _btnDiagBack.Click += delegate { SwitchView(ActiveView.Setup); };
            root.Children.Add(_btnDiagBack);

            scroll.Content = root;
            return scroll;
        }

        private DiagRow AddDiagRow(StackPanel parent, bool monoDetail, bool topDivider)
        {
            if (topDivider)
            {
                Border divider = new Border();
                divider.Height = 1;
                divider.SetResourceReference(Border.BackgroundProperty, KeyDivider);
                parent.Children.Add(divider);
            }

            Grid row = new Grid();
            row.Margin = new Thickness(14, 9, 14, 9);
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            StackPanel left = new StackPanel();
            left.Margin = new Thickness(0, 0, 12, 0);

            TextBlock titleText = new TextBlock();
            titleText.FontSize = 11.5;
            titleText.FontWeight = FontWeights.SemiBold;
            titleText.SetResourceReference(TextBlock.ForegroundProperty, KeyTextPrimary);
            left.Children.Add(titleText);

            TextBlock detailText = new TextBlock();
            detailText.FontSize = monoDetail ? 10 : 11;
            if (monoDetail)
            {
                detailText.FontFamily = FontMono;
            }
            detailText.TextWrapping = TextWrapping.Wrap;
            detailText.Margin = new Thickness(0, 2, 0, 0);
            detailText.SetResourceReference(TextBlock.ForegroundProperty, KeyTextSecondary);
            left.Children.Add(detailText);

            TextBlock extraText = new TextBlock();
            extraText.FontSize = 9.5;
            extraText.FontFamily = FontMono;
            extraText.TextWrapping = TextWrapping.Wrap;
            extraText.Margin = new Thickness(0, 2, 0, 0);
            extraText.Visibility = Visibility.Collapsed;
            extraText.SetResourceReference(TextBlock.ForegroundProperty, KeyTextMuted);
            left.Children.Add(extraText);

            Grid.SetColumn(left, 0);
            row.Children.Add(left);

            StackPanel right = new StackPanel();
            right.Orientation = Orientation.Horizontal;
            right.VerticalAlignment = VerticalAlignment.Top;
            right.Margin = new Thickness(0, 1, 0, 0);

            Ellipse dot = new Ellipse();
            dot.Width = 6;
            dot.Height = 6;
            dot.VerticalAlignment = VerticalAlignment.Center;
            dot.Margin = new Thickness(0, 1, 6, 0);
            dot.SetResourceReference(Shape.FillProperty, KeyTextMuted);
            right.Children.Add(dot);

            TextBlock statusText = new TextBlock();
            statusText.FontSize = 11;
            statusText.FontWeight = FontWeights.SemiBold;
            statusText.VerticalAlignment = VerticalAlignment.Center;
            statusText.SetResourceReference(TextBlock.ForegroundProperty, KeyTextSecondary);
            right.Children.Add(statusText);

            Grid.SetColumn(right, 1);
            row.Children.Add(right);

            parent.Children.Add(row);

            DiagRow diagRow = new DiagRow();
            diagRow.TitleText = titleText;
            diagRow.DetailText = detailText;
            diagRow.ExtraText = extraText;
            diagRow.StatusDot = dot;
            diagRow.StatusText = statusText;
            return diagRow;
        }

        // === Lifecycle & Interactions ===

        private void OnWindowLoaded(object sender, RoutedEventArgs e)
        {
            RefreshEnvironmentAsync();
        }

        private void OnWindowClosing(object sender, System.ComponentModel.CancelEventArgs e)
        {
            if (_isRunning)
            {
                e.Cancel = true;
            }
        }

        private void OnWindowClosed(object sender, EventArgs e)
        {
            _isClosed = true;
        }

        private void OnWindowPreviewKeyDown(object sender, KeyEventArgs e)
        {
            if (e.Key == Key.Escape && _activeView == ActiveView.Diagnostics && !_isRunning)
            {
                SwitchView(ActiveView.Setup);
                e.Handled = true;
            }
        }

        private void OnHeaderMouseLeftButtonDown(object sender, MouseButtonEventArgs e)
        {
            if (e != null && e.ChangedButton == MouseButton.Left && e.ButtonState == MouseButtonState.Pressed)
            {
                try
                {
                    DragMove();
                }
                catch
                {
                    // Ignore DragMove race on quick release
                }
            }
        }

        private void OnCloseButtonClick(object sender, RoutedEventArgs e)
        {
            if (_isRunning)
            {
                return;
            }
            Close();
        }

        private void OnThemeToggleClick(object sender, RoutedEventArgs e)
        {
            _isLightTheme = !_isLightTheme;
            ApplyTheme(_isLightTheme);
            ApplyLocalization();
        }

        private void OnHeaderNavClick(object sender, RoutedEventArgs e)
        {
            SwitchView(_activeView == ActiveView.Setup ? ActiveView.Diagnostics : ActiveView.Setup);
        }

        private void SwitchView(ActiveView view)
        {
            _activeView = view;
            _viewSetup.Visibility = (view == ActiveView.Setup) ? Visibility.Visible : Visibility.Collapsed;
            _viewDiagnostics.Visibility = (view == ActiveView.Diagnostics) ? Visibility.Visible : Visibility.Collapsed;
            UpdateHeaderText();
        }

        private void OnLanguageSelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            if (_suppressUiEvents)
            {
                return;
            }

            ComboBoxItem item = _cmbLanguage.SelectedItem as ComboBoxItem;
            if (item == null || item.Tag == null)
            {
                return;
            }

            string code = InstallerEngine.NormalizeLanguageCode(item.Tag as string);
            if (string.Equals(_selectedLanguage, code, StringComparison.Ordinal))
            {
                return;
            }

            _userChangedLanguage = true;
            _selectedLanguage = code;
            ApplyLocalization();
            UpdateSetupView();
            ApplySystemDiagnostics(_envStatus);
        }

        private void OnApplyLanguageClick(object sender, RoutedEventArgs e)
        {
            if (_isRunning || _isInspecting)
            {
                return;
            }

            string langToSave = _selectedLanguage;
            _isInspecting = true;
            UpdateInteractiveControls();

            ThreadPool.QueueUserWorkItem(delegate
            {
                InstallerEngine.SaveLanguagePreference(null, langToSave, OnWorkerLogCallback);
                EnvironmentStatus refreshed = null;
                try
                {
                    refreshed = InstallerEngine.InspectEnvironment(null);
                }
                catch
                {
                    refreshed = null;
                }

                Dispatcher.BeginInvoke(DispatcherPriority.Normal, new Action(delegate
                {
                    if (_isClosed)
                    {
                        return;
                    }
                    _isInspecting = false;
                    if (refreshed != null)
                    {
                        _envStatus = refreshed;
                    }
                    ApplySystemDiagnostics(_envStatus);
                    UpdateSetupView();
                    UpdateInteractiveControls();
                }));
            });
        }

        private void OnActionSelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            if (_suppressUiEvents)
            {
                return;
            }

            ComboBoxItem item = _cmbAction.SelectedItem as ComboBoxItem;
            if (item != null && item.Tag is SetupAction)
            {
                _userChangedAction = true;
                _selectedAction = (SetupAction)item.Tag;
                UpdateSetupView();
            }
        }

        private void OnClosePremiereNowClick(object sender, RoutedEventArgs e)
        {
            if (_isRunning || _isClosingPremiere || _isInspecting)
            {
                return;
            }

            _isClosingPremiere = true;
            _isFinished = false;
            _activeOperation = OperationKind.ClosingPremiere;
            _progressBar.SetResourceReference(Control.ForegroundProperty, KeyAccent);
            _lastStepTitle = T("Closing Adobe Premiere Pro...", "Encerrando o Adobe Premiere Pro...");
            _lastStepDetail = T("Requesting graceful shutdown...", "Solicitando encerramento seguro...");
            SetProgressImmediate(15, _lastStepTitle, _lastStepDetail);
            AppendLogLine(T("=== Requesting graceful shutdown of Adobe Premiere Pro ===", "=== Solicitando encerramento do Adobe Premiere Pro ==="));
            UpdateSetupView();
            UpdateInteractiveControls();

            ThreadPool.QueueUserWorkItem(delegate
            {
                bool closed = false;
                Exception error = null;
                try
                {
                    closed = InstallerEngine.TryClosePremiereProcessesGracefully(8000, OnWorkerLogCallback);
                }
                catch (Exception ex)
                {
                    error = ex;
                }

                Dispatcher.BeginInvoke(DispatcherPriority.Normal, new Action(delegate
                {
                    if (_isClosed)
                    {
                        return;
                    }

                    _isClosingPremiere = false;
                    _activeOperation = OperationKind.None;

                    if (error != null)
                    {
                        AppendLogLine(string.Format("[Premiere] Error closing: {0}", error.Message));
                    }
                    else if (closed)
                    {
                        AppendLogLine(T("[Premiere] Adobe Premiere Pro closed cleanly.", "[Premiere] Adobe Premiere Pro encerrado."));
                    }
                    else
                    {
                        AppendLogLine(T("[Premiere] Timed out waiting for Premiere Pro to exit.", "[Premiere] Tempo esgotado aguardando o Premiere Pro fechar."));
                    }

                    RefreshEnvironmentAsync();
                }));
            });
        }

        private void OnContinueClick(object sender, RoutedEventArgs e)
        {
            if (_isRunning || _isInspecting || _isClosingPremiere)
            {
                return;
            }

            bool installed = IsAnyAlbertInstalled(_envStatus);
            if (!installed)
            {
                StartInstallOperation(InstallMode.InstallOrUpdate, OperationKind.Install, false);
                return;
            }

            if (_selectedAction == SetupAction.ControlSurface)
            {
                StartControlSurfaceSetup();
                return;
            }

            if (_selectedAction == SetupAction.Uninstall)
            {
                bool removeUserData = (_chkRemoveUserData.IsChecked == true);
                StartInstallOperation(InstallMode.Uninstall, OperationKind.Uninstall, removeUserData);
                return;
            }

            if (_selectedAction == SetupAction.Repair)
            {
                StartInstallOperation(InstallMode.Repair, OperationKind.Repair, false);
                return;
            }

            StartInstallOperation(InstallMode.InstallOrUpdate, OperationKind.Update, false);
        }

        private void OnDoneClick(object sender, RoutedEventArgs e)
        {
            if (_isRunning)
            {
                return;
            }

            if (_lastResult != null && _lastResult.Ok)
            {
                Close();
                return;
            }

            _isFinished = false;
            _lastResult = null;
            _activeOperation = OperationKind.None;
            UpdateSetupView();
        }

        private void OnBackToOptionsClick(object sender, RoutedEventArgs e)
        {
            if (_isRunning)
            {
                return;
            }

            _isFinished = false;
            _lastResult = null;
            _activeOperation = OperationKind.None;
            UpdateSetupView();
        }

        // === Background Engine Execution ===

        private void RefreshEnvironmentAsync()
        {
            if (_isInspecting || _isRunning)
            {
                return;
            }

            _isInspecting = true;
            UpdateInteractiveControls();

            ThreadPool.QueueUserWorkItem(delegate
            {
                EnvironmentStatus status = null;
                Exception error = null;
                try
                {
                    status = InstallerEngine.InspectEnvironment(null);
                }
                catch (Exception ex)
                {
                    error = ex;
                }

                Dispatcher.BeginInvoke(DispatcherPriority.Normal, new Action(delegate
                {
                    if (_isClosed)
                    {
                        return;
                    }

                    _isInspecting = false;

                    if (error != null)
                    {
                        AppendLogLine(string.Format("[System] Inspection error: {0}", error.Message));
                    }
                    else if (status != null)
                    {
                        _envStatus = status;

                        if (!_userChangedLanguage && !string.IsNullOrEmpty(status.ConfiguredLanguage))
                        {
                            string normalized = InstallerEngine.NormalizeLanguageCode(status.ConfiguredLanguage);
                            if (!string.Equals(_selectedLanguage, normalized, StringComparison.Ordinal))
                            {
                                _selectedLanguage = normalized;
                                SelectLanguageCombo(_selectedLanguage);
                            }
                        }

                        if (!_userChangedAction && IsAnyAlbertInstalled(status))
                        {
                            _selectedAction = IsUpdateOrRepairSuggested(status)
                                ? SetupAction.Update
                                : SetupAction.Repair;
                            SelectActionCombo(_selectedAction);
                        }
                    }

                    ApplyLocalization();
                    ApplySystemDiagnostics(_envStatus);
                    UpdateSetupView();
                    UpdateInteractiveControls();
                }));
            });
        }

        private void RefreshEnvironmentAfterOperation()
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                EnvironmentStatus status = null;
                try
                {
                    status = InstallerEngine.InspectEnvironment(null);
                }
                catch
                {
                    status = null;
                }

                if (status == null)
                {
                    return;
                }

                Dispatcher.BeginInvoke(DispatcherPriority.Normal, new Action(delegate
                {
                    if (_isClosed)
                    {
                        return;
                    }

                    _envStatus = status;
                    if (!IsAnyAlbertInstalled(status))
                    {
                        _userChangedAction = false;
                        _selectedAction = SetupAction.Update;
                        SelectActionCombo(_selectedAction);
                    }
                    ApplySystemDiagnostics(status);
                    UpdateSetupView();
                    UpdateInteractiveControls();
                }));
            });
        }

        private void StartInstallOperation(InstallMode mode, OperationKind opKind, bool removeUserData)
        {
            _isRunning = true;
            _isFinished = false;
            _activeOperation = opKind;
            _lastResult = null;

            bool closePremiereFirst = (opKind != OperationKind.Uninstall) && (_chkClosePremiere.IsChecked == true);
            string languageToPersist = _selectedLanguage;
            bool userChangedLanguage = _userChangedLanguage;

            _progressBar.SetResourceReference(
                Control.ForegroundProperty,
                opKind == OperationKind.Uninstall ? KeyDanger : KeyAccent);
            _lastStepTitle = GetRunningHeadline(opKind);
            _lastStepDetail = T("Preparing environment...", "Preparando ambiente...");
            SetProgressImmediate(4, _lastStepTitle, _lastStepDetail);

            AppendLogLine(string.Format("=== Starting operation: {0} ===", mode));
            UpdateSetupView();
            UpdateInteractiveControls();

            ThreadPool.QueueUserWorkItem(delegate
            {
                InstallResult result = null;
                Exception error = null;
                try
                {
                    result = InstallerEngine.ExecuteInstall(
                        mode,
                        closePremiereFirst,
                        removeUserData,
                        null,
                        false,
                        OnWorkerProgressCallback,
                        OnWorkerLogCallback);

                    if (result != null && result.Ok && mode != InstallMode.Uninstall)
                    {
                        InstallerEngine.SaveLanguagePreferenceIfNeeded(null, languageToPersist, userChangedLanguage, OnWorkerLogCallback);
                    }
                }
                catch (Exception ex)
                {
                    error = ex;
                }

                Dispatcher.BeginInvoke(DispatcherPriority.Normal, new Action(delegate
                {
                    if (_isClosed)
                    {
                        return;
                    }
                    CompleteOperation(result, error);
                }));
            });
        }

        private void StartControlSurfaceSetup()
        {
            _isRunning = true;
            _isFinished = false;
            _activeOperation = OperationKind.ControlSurfaceSetup;
            _lastResult = null;

            string languageToPersist = _selectedLanguage;
            bool userChangedLanguage = _userChangedLanguage;

            _progressBar.SetResourceReference(Control.ForegroundProperty, KeyAccent);
            _lastStepTitle = GetRunningHeadline(OperationKind.ControlSurfaceSetup);
            _lastStepDetail = T("Extracting & verifying .acsrf binary...", "Extraindo e verificando bin\u00E1rio .acsrf...");
            SetProgressImmediate(6, _lastStepTitle, _lastStepDetail);

            AppendLogLine("=== Configuring Native ControlSurface (.acsrf) ===");
            UpdateSetupView();
            UpdateInteractiveControls();

            ThreadPool.QueueUserWorkItem(delegate
            {
                InstallResult result = null;
                Exception error = null;
                try
                {
                    result = InstallerEngine.ExecuteControlSurfaceSetup(
                        null,
                        false,
                        OnWorkerProgressCallback,
                        OnWorkerLogCallback);

                    if (result != null && result.Ok)
                    {
                        InstallerEngine.SaveLanguagePreferenceIfNeeded(null, languageToPersist, userChangedLanguage, OnWorkerLogCallback);
                    }
                }
                catch (Exception ex)
                {
                    error = ex;
                }

                Dispatcher.BeginInvoke(DispatcherPriority.Normal, new Action(delegate
                {
                    if (_isClosed)
                    {
                        return;
                    }
                    CompleteOperation(result, error);
                }));
            });
        }

        private void OnWorkerProgressCallback(InstallStepReport report)
        {
            if (report == null)
            {
                return;
            }

            Dispatcher.BeginInvoke(DispatcherPriority.Normal, new Action(delegate
            {
                if (_isClosed || !_isRunning)
                {
                    return;
                }

                int percent = Math.Max(0, Math.Min(100, report.Percent));
                string title = !string.IsNullOrEmpty(report.Title)
                    ? report.Title
                    : GetRunningHeadline(_activeOperation);
                string detail = !string.IsNullOrEmpty(report.Detail)
                    ? report.Detail
                    : title;

                _lastStepTitle = title;
                _lastStepDetail = detail;
                AnimateProgress(percent, title, detail);
            }));
        }

        private void OnWorkerLogCallback(string line)
        {
            if (string.IsNullOrEmpty(line))
            {
                return;
            }

            Dispatcher.BeginInvoke(DispatcherPriority.Normal, new Action(delegate
            {
                if (_isClosed)
                {
                    return;
                }
                AppendLogLine(line);
            }));
        }

        private void CompleteOperation(InstallResult result, Exception error)
        {
            _isRunning = false;
            _isFinished = true;

            if (error != null)
            {
                result = new InstallResult
                {
                    Ok = false,
                    Cancelled = false,
                    ErrorMessage = error.Message,
                    Summary = T("Unexpected error during installation.", "Erro inesperado durante a opera\u00E7\u00E3o.")
                };
                AppendLogLine(string.Format("[ERROR] {0}", error));
            }

            if (result == null)
            {
                result = new InstallResult
                {
                    Ok = false,
                    Cancelled = false,
                    Summary = T("Operation finished without status details.", "Opera\u00E7\u00E3o finalizada sem resposta detalhada.")
                };
            }

            _lastResult = result;
            UpdateSetupView();
            UpdateInteractiveControls();
            RefreshEnvironmentAfterOperation();
        }

        // === Localization & UI Synchronization ===

        private bool IsPortuguese()
        {
            return string.Equals(_selectedLanguage, "pt-BR", StringComparison.OrdinalIgnoreCase);
        }

        private string T(string en, string pt)
        {
            return IsPortuguese() ? pt : en;
        }

        private void ApplyLocalization()
        {
            Title = T("Albert Installer", "Instalador do Albert");
            _txtWindowTitle.Text = Title;

            _btnThemeToggle.ToolTip = _isLightTheme
                ? T("Switch to Dark theme", "Mudar para tema escuro")
                : T("Switch to Light theme", "Mudar para tema claro");
            _btnMinimize.ToolTip = T("Minimize", "Minimizar");
            _btnClose.ToolTip = _isRunning
                ? T("Please wait for the current step to finish", "Aguarde a conclus\u00E3o da etapa atual")
                : T("Close", "Fechar");

            _txtProductHeadline.Text = T("Albert for Premiere Pro", "Albert para Premiere Pro");
            _txtOptionsTitle.Text = T("Installation Options", "Op\u00E7\u00F5es de Instala\u00E7\u00E3o");
            _lblLanguage.Text = T("Language:", "Idioma:");
            _btnApplyLanguage.Content = T("Apply now", "Aplicar agora");

            _lblLocation.Text = T("Location:", "Local:");
            _txtLocationValue.Text = T("Default Location (CEP & UXP)", "Local Padr\u00E3o (CEP e UXP)");
            _btnLocationInspect.ToolTip = T("View target directories & SHA-256 hashes", "Ver diret\u00F3rios de destino e hashes SHA-256");

            _lblAction.Text = T("Action:", "A\u00E7\u00E3o:");
            UpdateActionComboItems();

            _chkRemoveUserData.Content = new TextBlock
            {
                Text = T("Remove saved Trays, Plates and settings", "Remover Trays, Plates e configura\u00E7\u00F5es salvas"),
                TextWrapping = TextWrapping.Wrap
            };

            _chkClosePremiere.Content = new TextBlock
            {
                Text = T("Close Adobe Premiere Pro before continuing", "Fechar Adobe Premiere Pro antes de continuar"),
                TextWrapping = TextWrapping.Wrap
            };
            _btnClosePremiereNow.Content = T("Close now", "Fechar agora");

            _btnBackToOptions.Content = T("Back to Setup", "Voltar \u00E0s Op\u00E7\u00F5es");
            _btnViewLogs.Content = T("View Logs", "Ver Logs");

            // Diagnostics labels
            _diagPremiere.TitleText.Text = "Adobe Premiere Pro";
            _diagCep.TitleText.Text = T("CEP Extension", "Extens\u00E3o CEP");
            _diagUxp.TitleText.Text = T("UXP Bridge", "Bridge UXP");
            _diagControlSurface.TitleText.Text = "ControlSurface (.acsrf)";
            _diagDebugCep.TitleText.Text = T("CEP PlayerDebugMode", "Debug CEP (PlayerDebugMode)");
            _diagFfmpeg.TitleText.Text = "FFmpeg";
            _diagUserData.TitleText.Text = T("User Data", "Dados do Usu\u00E1rio");
            _diagLanguage.TitleText.Text = T("Saved Language", "Idioma Salvo");

            _btnDiagRefresh.Content = T("Refresh", "Atualizar");
            _btnDiagOpenLogs.Content = T("Open Logs Folder", "Abrir Pasta de Logs");
            _btnDiagBack.Content = T("\u2190 Back to Setup", "\u2190 Voltar \u00E0 Instala\u00E7\u00E3o");
            UpdateLogCountLabel();

            UpdateHeaderText();
        }

        private void UpdateActionComboItems()
        {
            _suppressUiEvents = true;
            try
            {
                int selectedIndex = _cmbAction.SelectedIndex;
                _itemActionUpdate.Content = T("Update / Reinstall Albert", "Atualizar / Reinstalar Albert");
                _itemActionRepair.Content = T("Repair Installation", "Reparar Instala\u00E7\u00E3o");
                _itemActionCs.Content = T("Configure Native ControlSurface", "Configurar ControlSurface Nativo");
                _itemActionUninstall.Content = T("Uninstall Albert...", "Desinstalar o Albert...");
                if (selectedIndex >= 0)
                {
                    _cmbAction.SelectedIndex = -1;
                    _cmbAction.SelectedIndex = selectedIndex;
                }
            }
            finally
            {
                _suppressUiEvents = false;
            }
        }

        private void SelectLanguageCombo(string code)
        {
            _suppressUiEvents = true;
            try
            {
                _cmbLanguage.SelectedIndex = string.Equals(code, "pt-BR", StringComparison.OrdinalIgnoreCase) ? 1 : 0;
            }
            finally
            {
                _suppressUiEvents = false;
            }
        }

        private void SelectActionCombo(SetupAction action)
        {
            _suppressUiEvents = true;
            try
            {
                if (action == SetupAction.Repair)
                {
                    _cmbAction.SelectedIndex = 1;
                }
                else if (action == SetupAction.ControlSurface)
                {
                    _cmbAction.SelectedIndex = 2;
                }
                else if (action == SetupAction.Uninstall)
                {
                    _cmbAction.SelectedIndex = 3;
                }
                else
                {
                    _cmbAction.SelectedIndex = 0;
                }
            }
            finally
            {
                _suppressUiEvents = false;
            }
        }

        private void UpdateHeaderText()
        {
            if (_activeView == ActiveView.Diagnostics)
            {
                _txtBannerTitle.Text = T("Diagnostics", "Diagn\u00F3stico");
                _txtBannerSubtitle.Text = T("SYSTEM DETAILS", "DETALHES DO SISTEMA");
                _btnHeaderNav.Content = T("\u2190 Setup", "\u2190 Instala\u00E7\u00E3o");
                return;
            }

            _txtBannerTitle.Text = T("Installation", "Instala\u00E7\u00E3o");
            _btnHeaderNav.Content = T("System & Logs", "Sistema e Logs");

            if (_isRunning || _isClosingPremiere)
            {
                _txtBannerSubtitle.Text = T("PROGRESS", "PROGRESSO");
            }
            else if (_isFinished)
            {
                _txtBannerSubtitle.Text = T("COMPLETE", "CONCLU\u00CDDO");
            }
            else
            {
                _txtBannerSubtitle.Text = T("OPTIONS", "OP\u00C7\u00D5ES");
            }
        }

        private void UpdateSetupView()
        {
            UpdateHeaderText();

            string appVer = (_envStatus != null && !string.IsNullOrEmpty(_envStatus.AppVersion))
                ? _envStatus.AppVersion
                : SafeGetBundledVersion();
            string osName = (_envStatus != null && !string.IsNullOrEmpty(_envStatus.OsDisplayName))
                ? _envStatus.OsDisplayName
                : "Windows";
            string latestProfile = (_envStatus != null)
                ? GetLatestPremiereProfile(_envStatus.PremiereProfileVersions)
                : null;
            string premiereLabel = !string.IsNullOrEmpty(latestProfile)
                ? string.Format("Premiere {0}", latestProfile)
                : "Premiere Pro";

            _txtMetaSummary.Text = string.Format("{0} \u00B7 {1} \u00B7 {2}", FormatVersionTag(appVer), osName, premiereLabel);

            bool installed = IsAnyAlbertInstalled(_envStatus);
            if (_envStatus != null && _envStatus.PremiereRunning)
            {
                _statusBadgePanel.Visibility = Visibility.Visible;
                _statusDot.SetResourceReference(Shape.FillProperty, KeyAmber);
                _txtStatusBadge.SetResourceReference(TextBlock.ForegroundProperty, KeyAmber);
                _txtStatusBadge.Text = T("Premiere Open", "Premiere Aberto");
            }
            else if (_envStatus != null && _envStatus.CepInstalled && _envStatus.UxpInstalled)
            {
                _statusBadgePanel.Visibility = Visibility.Visible;
                _statusDot.SetResourceReference(Shape.FillProperty, KeySuccess);
                _txtStatusBadge.SetResourceReference(TextBlock.ForegroundProperty, KeySuccess);
                string instVer = !string.IsNullOrEmpty(_envStatus.ExistingVersion)
                    ? FormatVersionTag(_envStatus.ExistingVersion)
                    : FormatVersionTag(appVer);
                _txtStatusBadge.Text = T(string.Format("Installed {0}", instVer), string.Format("Instalado {0}", instVer));
            }
            else if (installed)
            {
                _statusBadgePanel.Visibility = Visibility.Visible;
                _statusDot.SetResourceReference(Shape.FillProperty, KeyAmber);
                _txtStatusBadge.SetResourceReference(TextBlock.ForegroundProperty, KeyAmber);
                _txtStatusBadge.Text = T("Partial Install", "Instala\u00E7\u00E3o Parcial");
            }
            else
            {
                _statusBadgePanel.Visibility = Visibility.Collapsed;
            }

            // Switch between Options, Progress, and Completion states
            if (_isRunning || _isClosingPremiere)
            {
                _optionsColumn.Visibility = Visibility.Collapsed;
                _progressPanel.Visibility = Visibility.Visible;
                _completionPanel.Visibility = Visibility.Collapsed;
                return;
            }

            if (_isFinished && _lastResult != null)
            {
                _optionsColumn.Visibility = Visibility.Collapsed;
                _progressPanel.Visibility = Visibility.Collapsed;
                _completionPanel.Visibility = Visibility.Visible;
                RenderCompletionState();
                return;
            }

            _optionsColumn.Visibility = Visibility.Visible;
            _progressPanel.Visibility = Visibility.Collapsed;
            _completionPanel.Visibility = Visibility.Collapsed;

            // Show "Apply now" link only if Albert is installed and selected language differs from saved config
            string configuredLang = (_envStatus != null && !string.IsNullOrEmpty(_envStatus.ConfiguredLanguage))
                ? InstallerEngine.NormalizeLanguageCode(_envStatus.ConfiguredLanguage)
                : "en";
            bool showApplyLang = installed &&
                !string.Equals(_selectedLanguage, configuredLang, StringComparison.OrdinalIgnoreCase);
            _btnApplyLanguage.Visibility = showApplyLang ? Visibility.Visible : Visibility.Collapsed;

            // Action dropdown visibility
            _actionFieldPanel.Visibility = installed ? Visibility.Visible : Visibility.Collapsed;
            bool isUninstall = installed && (_selectedAction == SetupAction.Uninstall);
            _chkRemoveUserData.Visibility = isUninstall ? Visibility.Visible : Visibility.Collapsed;

            // Conditional Premiere Open row (ONLY when PremiereRunning and NOT Uninstall)
            bool showPremiereRow = (_envStatus != null && _envStatus.PremiereRunning && !isUninstall);
            _premiereOpenRow.Visibility = showPremiereRow ? Visibility.Visible : Visibility.Collapsed;

            // Component summary line
            if (isUninstall)
            {
                _txtComponentSummary.Text = T(
                    "Removes CEP extension, UXP Bridge and ControlSurface entries.",
                    "Remove extens\u00E3o CEP, Bridge UXP e registros do ControlSurface.");
            }
            else if (installed && _selectedAction == SetupAction.ControlSurface)
            {
                if (_envStatus != null && !_envStatus.HasControlSurfacePayload)
                {
                    _txtComponentSummary.Text = T(
                        "ControlSurface (.acsrf) binary was not bundled in this package.",
                        "O bin\u00E1rio ControlSurface (.acsrf) n\u00E3o foi inclu\u00EDdo neste pacote.");
                }
                else
                {
                    _txtComponentSummary.Text = T(
                        "Installs native .acsrf plugin and registers Premiere ControlSurface.",
                        "Instala o plugin nativo .acsrf e registra o ControlSurface no Premiere.");
                }
            }
            else if (_envStatus != null && _envStatus.ControlSurfaceUpToDate)
            {
                _txtComponentSummary.Text = T(
                    "Native ControlSurface up to date \u00B7 Includes CEP debug setup.",
                    "ControlSurface nativo atualizado \u00B7 Inclui configura\u00E7\u00E3o debug CEP.");
            }
            else if (_envStatus != null && _envStatus.HasControlSurfacePayload)
            {
                _txtComponentSummary.Text = T(
                    "Includes CEP panel, UXP Bridge, native .acsrf & CEP debug setup.",
                    "Inclui painel CEP, Bridge UXP, .acsrf nativo e debug CEP.");
            }
            else
            {
                _txtComponentSummary.Text = T(
                    "Includes CEP panel, UXP Bridge & CEP debug setup.",
                    "Inclui painel CEP, Bridge UXP e configura\u00E7\u00E3o debug CEP.");
            }

            // Primary CTA style & label
            _btnContinue.Style = isUninstall ? _adobeDangerBtnStyle : _adobePrimaryBtnStyle;
            _btnContinue.Content = isUninstall
                ? T("Uninstall", "Desinstalar")
                : T("Continue", "Continuar");
        }

        private void RenderCompletionState()
        {
            if (_lastResult == null)
            {
                return;
            }

            if (_lastResult.Ok)
            {
                _completionBadge.SetResourceReference(Border.BackgroundProperty, KeySuccessSoft);
                _completionIcon.Data = Geometry.Parse(IconCheckLargePath);
                _completionIcon.SetResourceReference(Shape.StrokeProperty, KeySuccess);

                if (_activeOperation == OperationKind.Uninstall)
                {
                    _txtCompletionTitle.Text = T("Uninstall Complete", "Desinstala\u00E7\u00E3o Conclu\u00EDda");
                }
                else if (_activeOperation == OperationKind.Repair)
                {
                    _txtCompletionTitle.Text = T("Repair Complete", "Reparo Conclu\u00EDdo");
                }
                else if (_activeOperation == OperationKind.ControlSurfaceSetup)
                {
                    _txtCompletionTitle.Text = T("ControlSurface Configured", "ControlSurface Configurado");
                }
                else
                {
                    _txtCompletionTitle.Text = T("Installation Complete", "Instala\u00E7\u00E3o Conclu\u00EDda");
                }

                string summaryText = !string.IsNullOrEmpty(_lastResult.Summary)
                    ? _lastResult.Summary
                    : T("Albert is ready to use in Adobe Premiere Pro.", "O Albert est\u00E1 pronto para uso no Adobe Premiere Pro.");

                if (_lastResult.NeedsRestartPremiere)
                {
                    summaryText = T(
                        "Restart Adobe Premiere Pro to load the updated Albert extension.",
                        "Reinicie o Adobe Premiere Pro para carregar a extens\u00E3o atualizada.");
                }

                _txtCompletionSummary.Text = summaryText;
                _btnDone.Style = _adobePrimaryBtnStyle;
                _btnDone.Content = T("Done", "Concluir");
            }
            else if (_lastResult.Cancelled)
            {
                _completionBadge.SetResourceReference(Border.BackgroundProperty, KeyAmberSoft);
                _completionIcon.Data = Geometry.Parse(IconWarnLargePath);
                _completionIcon.SetResourceReference(Shape.StrokeProperty, KeyAmber);

                _txtCompletionTitle.Text = T("Operation Cancelled", "Opera\u00E7\u00E3o Cancelada");
                _txtCompletionSummary.Text = !string.IsNullOrEmpty(_lastResult.Summary)
                    ? _lastResult.Summary
                    : T("No changes were finalized.", "Nenhuma altera\u00E7\u00E3o foi conclu\u00EDda.");
                _btnDone.Style = _adobePrimaryBtnStyle;
                _btnDone.Content = T("Back", "Voltar");
            }
            else
            {
                _completionBadge.SetResourceReference(Border.BackgroundProperty, KeyDangerSoft);
                _completionIcon.Data = Geometry.Parse(IconAlertLargePath);
                _completionIcon.SetResourceReference(Shape.StrokeProperty, KeyDanger);

                _txtCompletionTitle.Text = T("Operation Failed", "Falha na Opera\u00E7\u00E3o");
                _txtCompletionSummary.Text = !string.IsNullOrEmpty(_lastResult.ErrorMessage)
                    ? _lastResult.ErrorMessage
                    : (!string.IsNullOrEmpty(_lastResult.Summary)
                        ? _lastResult.Summary
                        : T("Check the diagnostics log for details.", "Consulte os logs em Diagn\u00F3stico para detalhes."));
                _btnDone.Style = _adobePrimaryBtnStyle;
                _btnDone.Content = T("Back", "Voltar");
            }
        }

        private void UpdateInteractiveControls()
        {
            bool idle = !_isRunning && !_isInspecting && !_isClosingPremiere;

            _cmbLanguage.IsEnabled = idle;
            _btnApplyLanguage.IsEnabled = idle;
            _cmbAction.IsEnabled = idle;
            _chkRemoveUserData.IsEnabled = idle;
            _chkClosePremiere.IsEnabled = idle;
            _btnClosePremiereNow.IsEnabled = idle;
            _btnLocationInspect.IsEnabled = !_isRunning;
            _btnHeaderNav.IsEnabled = !_isRunning;
            _btnDiagRefresh.IsEnabled = idle;
            _btnDiagBack.IsEnabled = !_isRunning;
            _btnDone.IsEnabled = !_isRunning;
            _btnBackToOptions.IsEnabled = !_isRunning;
            _btnClose.IsEnabled = !_isRunning;
            _btnClose.ToolTip = _isRunning
                ? T("Please wait for the current step to finish", "Aguarde a conclus\u00E3o da etapa atual")
                : T("Close", "Fechar");

            bool csMissingForAction = IsAnyAlbertInstalled(_envStatus) &&
                _selectedAction == SetupAction.ControlSurface &&
                (_envStatus == null || !_envStatus.HasControlSurfacePayload);

            _btnContinue.IsEnabled = idle && !csMissingForAction;
        }

        private void ApplySystemDiagnostics(EnvironmentStatus status)
        {
            if (status == null)
            {
                SetDiagRow(_diagPremiere, T("Inspecting...", "Inspecionando..."), null, T("Checking", "Verificando"), KeyTextMuted);
                SetDiagRow(_diagCep, "-", null, "-", KeyTextMuted);
                SetDiagRow(_diagUxp, "-", null, "-", KeyTextMuted);
                SetDiagRow(_diagControlSurface, "-", null, "-", KeyTextMuted);
                SetDiagRow(_diagDebugCep, "-", null, "-", KeyTextMuted);
                SetDiagRow(_diagFfmpeg, "-", null, "-", KeyTextMuted);
                SetDiagRow(_diagUserData, "-", null, "-", KeyTextMuted);
                SetDiagRow(_diagLanguage, "-", null, "-", KeyTextMuted);
                return;
            }

            // 1. Premiere Pro
            string profilesText = (status.PremiereProfileVersions != null && status.PremiereProfileVersions.Length > 0)
                ? string.Join(", ", status.PremiereProfileVersions)
                : T("no profile detected", "nenhum perfil detectado");
            if (status.PremiereRunning)
            {
                SetDiagRow(
                    _diagPremiere,
                    T(string.Format("Running ({0}) \u00B7 Profiles: {1}", status.PremiereProcessCount, profilesText),
                      string.Format("Em execu\u00E7\u00E3o ({0}) \u00B7 Perfis: {1}", status.PremiereProcessCount, profilesText)),
                    null,
                    T("Open", "Aberto"),
                    KeyAmber);
            }
            else
            {
                SetDiagRow(
                    _diagPremiere,
                    T(string.Format("Closed \u00B7 Detected profiles: {0}", profilesText),
                      string.Format("Fechado \u00B7 Perfis detectados: {0}", profilesText)),
                    null,
                    T("Closed", "Fechado"),
                    KeySuccess);
            }

            // 2. CEP Extension
            string cepPath = !string.IsNullOrEmpty(status.CepTargetDir)
                ? status.CepTargetDir
                : "%APPDATA%\\Adobe\\CEP\\extensions\\com.albert.premiere";
            if (status.CepInstalled)
            {
                string ver = !string.IsNullOrEmpty(status.ExistingVersion)
                    ? FormatVersionTag(status.ExistingVersion)
                    : T("Installed", "Instalado");
                SetDiagRow(_diagCep, cepPath, null, ver, KeySuccess);
            }
            else
            {
                SetDiagRow(_diagCep, cepPath, null, T("Missing", "Ausente"), KeyTextMuted);
            }

            // 3. UXP Bridge
            string uxpPath = !string.IsNullOrEmpty(status.UxpTargetDir)
                ? status.UxpTargetDir
                : "%APPDATA%\\Adobe\\UXP\\Plugins\\External\\com.albert.bridge_0.1.0";
            SetDiagRow(
                _diagUxp,
                uxpPath,
                null,
                status.UxpInstalled ? T("Installed", "Instalado") : T("Missing", "Ausente"),
                status.UxpInstalled ? KeySuccess : KeyTextMuted);

            // 4. ControlSurface (.acsrf)
            string csPath = !string.IsNullOrEmpty(status.ControlSurfaceTargetPath)
                ? status.ControlSurfaceTargetPath
                : @"C:\Program Files\Adobe\Common\Plug-ins\ControlSurface\Albert_ControlSurface.acsrf";
            string hashLines = BuildControlSurfaceHashLines(status);
            if (!status.HasControlSurfacePayload)
            {
                SetDiagRow(_diagControlSurface, csPath, hashLines, T("Not bundled", "N\u00E3o inclu\u00EDdo"), KeyTextMuted);
            }
            else if (status.ControlSurfaceInstalled && status.ControlSurfaceUpToDate)
            {
                SetDiagRow(_diagControlSurface, csPath, hashLines, T("Up to date", "Atualizado"), KeySuccess);
            }
            else if (status.ControlSurfaceInstalled)
            {
                SetDiagRow(_diagControlSurface, csPath, hashLines, T("Outdated", "Desatualizado"), KeyAmber);
            }
            else
            {
                SetDiagRow(_diagControlSurface, csPath, hashLines, T("Not installed", "N\u00E3o instalado"), KeyAmber);
            }

            // 5. CEP PlayerDebugMode
            SetDiagRow(
                _diagDebugCep,
                T("Registry keys CSXS.9 .. CSXS.14 (PlayerDebugMode)", "Chaves CSXS.9 .. CSXS.14 (PlayerDebugMode)"),
                null,
                status.PlayerDebugModeEnabled ? T("Enabled", "Ativo") : T("Disabled", "Inativo"),
                status.PlayerDebugModeEnabled ? KeySuccess : KeyAmber);

            // 6. FFmpeg
            if (status.FfmpegFound)
            {
                string ffLoc = !string.IsNullOrEmpty(status.FfmpegLocation)
                    ? status.FfmpegLocation
                    : T("Available in PATH", "Dispon\u00EDvel no PATH");
                SetDiagRow(_diagFfmpeg, ffLoc, null, T("Detected", "Detectado"), KeySuccess);
            }
            else
            {
                SetDiagRow(_diagFfmpeg, T("Not found in system PATH", "N\u00E3o encontrado no PATH do sistema"), null, T("Missing", "Ausente"), KeyAmber);
            }

            // 7. User Data
            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string userDataDir = !string.IsNullOrEmpty(localAppData)
                ? System.IO.Path.Combine(localAppData, "Albert")
                : "%LOCALAPPDATA%\\Albert";
            SetDiagRow(
                _diagUserData,
                userDataDir,
                null,
                status.UserDataPresent ? T("Present", "Presente") : T("Not created", "N\u00E3o criado"),
                status.UserDataPresent ? KeySuccess : KeyTextMuted);

            // 8. Saved Language
            string configJsonPath = System.IO.Path.Combine(userDataDir, "config.json");
            if (!string.IsNullOrEmpty(status.ConfiguredLanguage))
            {
                string norm = InstallerEngine.NormalizeLanguageCode(status.ConfiguredLanguage);
                string langDisplay = string.Equals(norm, "pt-BR", StringComparison.OrdinalIgnoreCase)
                    ? "Portugu\u00EAs (Brasil)"
                    : "English (US)";
                SetDiagRow(_diagLanguage, configJsonPath, null, langDisplay, KeySuccess);
            }
            else
            {
                SetDiagRow(_diagLanguage, configJsonPath, null, T("Default (en)", "Padr\u00E3o (en)"), KeyTextMuted);
            }
        }

        private string BuildControlSurfaceHashLines(EnvironmentStatus status)
        {
            List<string> lines = new List<string>();
            if (!string.IsNullOrEmpty(status.InstalledCsSha256))
            {
                lines.Add(T("Installed SHA-256: ", "Instalado SHA-256: ") + status.InstalledCsSha256.Trim().ToUpperInvariant());
            }
            if (!string.IsNullOrEmpty(status.BundledCsSha256))
            {
                lines.Add(T("Bundled SHA-256:   ", "Pacote SHA-256:    ") + status.BundledCsSha256.Trim().ToUpperInvariant());
            }
            return lines.Count > 0 ? string.Join(Environment.NewLine, lines.ToArray()) : null;
        }

        private void OnOpenLogsFolderClick(object sender, RoutedEventArgs e)
        {
            try
            {
                if (_lastResult != null && !string.IsNullOrEmpty(_lastResult.LogFilePath))
                {
                    if (System.IO.File.Exists(_lastResult.LogFilePath))
                    {
                        Process.Start("explorer.exe", string.Format("/select,\"{0}\"", _lastResult.LogFilePath));
                        return;
                    }
                    string resultDir = System.IO.Path.GetDirectoryName(_lastResult.LogFilePath);
                    if (!string.IsNullOrEmpty(resultDir) && System.IO.Directory.Exists(resultDir))
                    {
                        Process.Start("explorer.exe", resultDir);
                        return;
                    }
                }

                if (_envStatus != null && !string.IsNullOrEmpty(_envStatus.LogsDirectoryPath))
                {
                    if (System.IO.Directory.Exists(_envStatus.LogsDirectoryPath))
                    {
                        Process.Start("explorer.exe", _envStatus.LogsDirectoryPath);
                        return;
                    }
                    string parentDir = System.IO.Path.GetDirectoryName(_envStatus.LogsDirectoryPath);
                    if (!string.IsNullOrEmpty(parentDir) && System.IO.Directory.Exists(parentDir))
                    {
                        Process.Start("explorer.exe", parentDir);
                        return;
                    }
                }

                string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                string albertLogs = System.IO.Path.Combine(localAppData, System.IO.Path.Combine("Albert", "logs"));
                string albertRoot = System.IO.Path.Combine(localAppData, "Albert");
                string target = System.IO.Directory.Exists(albertLogs)
                    ? albertLogs
                    : (System.IO.Directory.Exists(albertRoot) ? albertRoot : System.IO.Path.GetTempPath());
                Process.Start("explorer.exe", target);
            }
            catch (Exception ex)
            {
                AppendLogLine(string.Format("[Logs] Could not open logs folder: {0}", ex.Message));
            }
        }

        private void AppendLogLine(string line)
        {
            _logLineCount++;
            _txtLogs.AppendText((_txtLogs.Text.Length > 0 ? Environment.NewLine : string.Empty) + line);
            _txtLogs.ScrollToEnd();
            UpdateLogCountLabel();
        }

        private void UpdateLogCountLabel()
        {
            if (_txtLogCount == null)
            {
                return;
            }
            if (_logLineCount == 1)
            {
                _txtLogCount.Text = T("1 line", "1 linha");
            }
            else
            {
                _txtLogCount.Text = T(string.Format("{0} lines", _logLineCount), string.Format("{0} linhas", _logLineCount));
            }
        }

        private void SetProgressImmediate(double value, string title, string detail)
        {
            _progressBar.BeginAnimation(ProgressBar.ValueProperty, null);
            _currentProgress = value;
            _progressBar.Value = value;
            _txtProgressTitle.Text = title;
            _txtProgressDetail.Text = detail;
            _txtProgressPercent.Text = string.Format("{0}%", (int)Math.Round(value));
        }

        private void AnimateProgress(double target, string title, string detail)
        {
            _txtProgressTitle.Text = title;
            _txtProgressDetail.Text = detail;
            _txtProgressPercent.Text = string.Format("{0}%", (int)Math.Round(target));

            if (Math.Abs(target - _currentProgress) < 0.1)
            {
                return;
            }

            DoubleAnimation anim = new DoubleAnimation();
            anim.From = _progressBar.Value;
            anim.To = target;
            anim.Duration = TimeSpan.FromMilliseconds(220);
            anim.EasingFunction = new QuadraticEase { EasingMode = EasingMode.EaseOut };

            _currentProgress = target;
            _progressBar.BeginAnimation(ProgressBar.ValueProperty, anim);
        }

        // === Vector & Diagnostic Row Helpers ===

        private void SetDiagRow(DiagRow row, string detail, string extra, string status, string statusColorKey)
        {
            if (row == null)
            {
                return;
            }
            row.DetailText.Text = !string.IsNullOrEmpty(detail) ? detail : "-";
            if (!string.IsNullOrEmpty(extra))
            {
                row.ExtraText.Text = extra;
                row.ExtraText.Visibility = Visibility.Visible;
            }
            else
            {
                row.ExtraText.Text = string.Empty;
                row.ExtraText.Visibility = Visibility.Collapsed;
            }

            row.StatusText.Text = status;
            row.StatusDot.SetResourceReference(Shape.FillProperty, statusColorKey);
            string textKey = string.Equals(statusColorKey, KeyTextMuted, StringComparison.Ordinal)
                ? KeyTextSecondary
                : statusColorKey;
            row.StatusText.SetResourceReference(TextBlock.ForegroundProperty, textKey);
        }

        private static UIElement BuildAlbertLogoVector(double width, double height)
        {
            // Exact geometric paths from docs/assets/albert-logo-dark.svg (viewBox 0 0 240 200)
            Canvas canvas = new Canvas();
            canvas.Width = 240;
            canvas.Height = 200;

            SolidColorBrush logoBrush = CreateFrozenBrush("#EEF2FA");

            Path leftLapel = new Path();
            leftLapel.Data = Geometry.Parse("M 80,26 C 46,38 22,64 20,82 C 42,114 80,150 116,184 C 98,140 88,86 80,26 Z");
            leftLapel.Fill = logoBrush;
            canvas.Children.Add(leftLapel);

            Path rightLapel = new Path();
            rightLapel.Data = Geometry.Parse("M 160,26 C 194,38 218,64 220,82 C 198,114 160,150 124,184 C 142,140 152,86 160,26 Z");
            rightLapel.Fill = logoBrush;
            canvas.Children.Add(rightLapel);

            Path leftBow = new Path();
            leftBow.Data = Geometry.Parse("M 90,36 L 113,48 L 113,60 L 90,72 L 82,54 Z");
            leftBow.Fill = logoBrush;
            canvas.Children.Add(leftBow);

            Path rightBow = new Path();
            rightBow.Data = Geometry.Parse("M 150,36 L 127,48 L 127,60 L 150,72 L 158,54 Z");
            rightBow.Fill = logoBrush;
            canvas.Children.Add(rightBow);

            Rectangle knot = new Rectangle();
            knot.Width = 10;
            knot.Height = 14;
            knot.RadiusX = 3;
            knot.RadiusY = 3;
            knot.Fill = logoBrush;
            Canvas.SetLeft(knot, 115);
            Canvas.SetTop(knot, 47);
            canvas.Children.Add(knot);

            Ellipse studTop = new Ellipse();
            studTop.Width = 7;
            studTop.Height = 7;
            studTop.Fill = logoBrush;
            Canvas.SetLeft(studTop, 116.5);
            Canvas.SetTop(studTop, 92.5);
            canvas.Children.Add(studTop);

            Ellipse studBottom = new Ellipse();
            studBottom.Width = 7;
            studBottom.Height = 7;
            studBottom.Fill = logoBrush;
            Canvas.SetLeft(studBottom, 116.5);
            Canvas.SetTop(studBottom, 112.5);
            canvas.Children.Add(studBottom);

            Viewbox viewbox = new Viewbox();
            viewbox.Width = width;
            viewbox.Height = height;
            viewbox.Stretch = Stretch.Uniform;
            viewbox.Child = canvas;
            return viewbox;
        }

        private static Path CreateStrokeIcon(string pathData, string brushKey, double width, double height, double strokeThickness)
        {
            Path path = new Path();
            path.Data = Geometry.Parse(pathData);
            path.Width = width;
            path.Height = height;
            path.Stretch = Stretch.Uniform;
            path.VerticalAlignment = VerticalAlignment.Center;
            path.HorizontalAlignment = HorizontalAlignment.Center;
            path.SetResourceReference(Shape.StrokeProperty, brushKey);
            path.StrokeThickness = strokeThickness;
            path.StrokeStartLineCap = PenLineCap.Round;
            path.StrokeEndLineCap = PenLineCap.Round;
            path.StrokeLineJoin = PenLineJoin.Round;
            path.Fill = Brushes.Transparent;
            return path;
        }

        // === Theme Engine ===

        private static bool DetectPreferredLightTheme()
        {
            try
            {
                return InstallerEngine.ShouldPreferLightTheme();
            }
            catch
            {
                return true;
            }
        }

        private void InitializeThemeResources()
        {
            SolidColorBrush transparentBrush = new SolidColorBrush(Colors.Transparent);
            transparentBrush.Freeze();
            Resources["TransparentBrush"] = transparentBrush;
            ApplyTheme(_isLightTheme);
        }

        private void ApplyTheme(bool isLight)
        {
            if (isLight)
            {
                SetResourceBrushColor(KeyWindowBarBg, "#FFFFFF");
                SetResourceBrushColor(KeyWindowBarBorder, "#E3E3E7");
                SetResourceBrushColor(KeyHeaderStripBg, "#1B1B1E");
                SetResourceBrushColor(KeyWindowCanvas, "#F0F0F2");
                SetResourceBrushColor(KeyCardSurface, "#FFFFFF");
                SetResourceBrushColor(KeyCardBorder, "#DCDCE2");
                SetResourceBrushColor(KeyDivider, "#E8E8EE");
                SetResourceBrushColor(KeyInputBg, "#FFFFFF");
                SetResourceBrushColor(KeyInputBorder, "#C6C6CD");
                SetResourceBrushColor(KeyInputBorderHover, "#9B9BA6");
                SetResourceBrushColor(KeyInputDivider, "#DCDCE2");
                SetResourceBrushColor(KeyComboItemHover, "#F0F2F5");
                SetResourceBrushColor(KeyPillSurface, "#E4E4E9");
                SetResourceBrushColor(KeyPillHover, "#D8D8DF");
                SetResourceBrushColor(KeyPillPressed, "#CCCCD5");
                SetResourceBrushColor(KeyLogConsole, "#F7F7F9");
                SetResourceBrushColor(KeyTextPrimary, "#2C2C2C");
                SetResourceBrushColor(KeyTextSecondary, "#6E6E77");
                SetResourceBrushColor(KeyTextMuted, "#8C8C96");
                SetResourceBrushColor(KeyAccent, "#1473E6");
                SetResourceBrushColor(KeyAccentHover, "#0D66D0");
                SetResourceBrushColor(KeyAccentPressed, "#095ABA");
                SetResourceBrushColor(KeyAccentSoft, "#181473E6");
                SetResourceBrushColor(KeyDestructiveSolid, "#D7373F");
                SetResourceBrushColor(KeyDestructiveSolidHover, "#C1272F");
                SetResourceBrushColor(KeyDestructiveSolidPressed, "#A81E25");
                SetResourceBrushColor(KeySuccess, "#2D9D78");
                SetResourceBrushColor(KeySuccessSoft, "#E6F6F0");
                SetResourceBrushColor(KeyAmber, "#D97706");
                SetResourceBrushColor(KeyAmberSoft, "#FEF3C7");
                SetResourceBrushColor(KeyDanger, "#D7373F");
                SetResourceBrushColor(KeyDangerSoft, "#FDECEE");
                SetResourceBrushColor(KeyOuterBorder, "#CFCFD6");
                SetResourceBrushColor(KeyCheckBoxBg, "#FFFFFF");
                SetResourceBrushColor(KeyCheckBoxBorder, "#B5B5C0");
                SetResourceBrushColor(KeyProgressTrack, "#DCDCE3");
                SetResourceBrushColor(KeyScrollThumb, "#30000000");
                SetResourceBrushColor(KeyScrollThumbHover, "#50000000");
                SetResourceBrushColor(KeyToolTipBg, "#FFFFFF");
                SetResourceBrushColor(KeyToolTipBorder, "#D2D2DA");
                SetResourceBrushColor(KeyChromeHover, "#ECECF0");
                SetResourceBrushColor(KeyChromePressed, "#E0E0E6");
            }
            else
            {
                SetResourceBrushColor(KeyWindowBarBg, "#1A1A1E");
                SetResourceBrushColor(KeyWindowBarBorder, "#2A2A30");
                SetResourceBrushColor(KeyHeaderStripBg, "#121215");
                SetResourceBrushColor(KeyWindowCanvas, "#222226");
                SetResourceBrushColor(KeyCardSurface, "#2B2B30");
                SetResourceBrushColor(KeyCardBorder, "#3A3A42");
                SetResourceBrushColor(KeyDivider, "#35353D");
                SetResourceBrushColor(KeyInputBg, "#18181C");
                SetResourceBrushColor(KeyInputBorder, "#3C3C44");
                SetResourceBrushColor(KeyInputBorderHover, "#585864");
                SetResourceBrushColor(KeyInputDivider, "#34343C");
                SetResourceBrushColor(KeyComboItemHover, "#282830");
                SetResourceBrushColor(KeyPillSurface, "#323239");
                SetResourceBrushColor(KeyPillHover, "#3E3E47");
                SetResourceBrushColor(KeyPillPressed, "#4A4A55");
                SetResourceBrushColor(KeyLogConsole, "#17171B");
                SetResourceBrushColor(KeyTextPrimary, "#F2F2F5");
                SetResourceBrushColor(KeyTextSecondary, "#A6A6B2");
                SetResourceBrushColor(KeyTextMuted, "#7A7A86");
                SetResourceBrushColor(KeyAccent, "#1473E6");
                SetResourceBrushColor(KeyAccentHover, "#2680EB");
                SetResourceBrushColor(KeyAccentPressed, "#0D66D0");
                SetResourceBrushColor(KeyAccentSoft, "#281473E6");
                SetResourceBrushColor(KeyDestructiveSolid, "#D7373F");
                SetResourceBrushColor(KeyDestructiveSolidHover, "#E34850");
                SetResourceBrushColor(KeyDestructiveSolidPressed, "#C1272F");
                SetResourceBrushColor(KeySuccess, "#33D17A");
                SetResourceBrushColor(KeySuccessSoft, "#1E3529");
                SetResourceBrushColor(KeyAmber, "#F5B942");
                SetResourceBrushColor(KeyAmberSoft, "#3A2F1B");
                SetResourceBrushColor(KeyDanger, "#F25C63");
                SetResourceBrushColor(KeyDangerSoft, "#3E2226");
                SetResourceBrushColor(KeyOuterBorder, "#383840");
                SetResourceBrushColor(KeyCheckBoxBg, "#18181C");
                SetResourceBrushColor(KeyCheckBoxBorder, "#4C4C58");
                SetResourceBrushColor(KeyProgressTrack, "#35353E");
                SetResourceBrushColor(KeyScrollThumb, "#2CFFFFFF");
                SetResourceBrushColor(KeyScrollThumbHover, "#48FFFFFF");
                SetResourceBrushColor(KeyToolTipBg, "#2D2D34");
                SetResourceBrushColor(KeyToolTipBorder, "#40404A");
                SetResourceBrushColor(KeyChromeHover, "#2E2E35");
                SetResourceBrushColor(KeyChromePressed, "#3A3A42");
            }

            if (_windowShadow != null)
            {
                _windowShadow.Opacity = isLight ? 0.14 : 0.34;
            }
            if (_tileShadow != null)
            {
                _tileShadow.Opacity = isLight ? 0.16 : 0.36;
            }
            if (_iconThemeToggle != null)
            {
                _iconThemeToggle.Data = Geometry.Parse(isLight ? IconMoonPath : IconSunPath);
            }
        }

        private void SetResourceBrushColor(string key, string hex)
        {
            Resources[key] = CreateFrozenBrush(hex);
        }

        private static SolidColorBrush CreateFrozenBrush(string hex)
        {
            SolidColorBrush brush = new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex));
            brush.Freeze();
            return brush;
        }

        // === Domain Helpers ===

        private static bool IsAnyAlbertInstalled(EnvironmentStatus status)
        {
            if (status == null)
            {
                return false;
            }
            return status.CepInstalled || status.UxpInstalled || !string.IsNullOrEmpty(status.ExistingVersion);
        }

        private static bool IsUpdateOrRepairSuggested(EnvironmentStatus status)
        {
            if (status == null)
            {
                return false;
            }
            string appVer = !string.IsNullOrEmpty(status.AppVersion) ? status.AppVersion : SafeGetBundledVersion();
            bool versionDiffers = !string.IsNullOrEmpty(status.ExistingVersion) &&
                !string.Equals(status.ExistingVersion, appVer, StringComparison.OrdinalIgnoreCase);
            return !status.CepInstalled || !status.UxpInstalled || versionDiffers;
        }

        private static string GetLatestPremiereProfile(string[] profiles)
        {
            if (profiles == null || profiles.Length == 0)
            {
                return null;
            }
            string best = null;
            Version bestVer = null;
            for (int i = 0; i < profiles.Length; i++)
            {
                string candidate = profiles[i];
                if (string.IsNullOrEmpty(candidate))
                {
                    continue;
                }
                Version parsed;
                if (Version.TryParse(candidate, out parsed))
                {
                    if (bestVer == null || parsed > bestVer)
                    {
                        bestVer = parsed;
                        best = candidate;
                    }
                }
                else if (best == null || string.Compare(candidate, best, StringComparison.OrdinalIgnoreCase) > 0)
                {
                    best = candidate;
                }
            }
            return best;
        }

        private string GetRunningHeadline(OperationKind kind)
        {
            if (kind == OperationKind.Update)
            {
                return T("Updating Albert...", "Atualizando o Albert...");
            }
            if (kind == OperationKind.Repair)
            {
                return T("Repairing Albert...", "Reparando o Albert...");
            }
            if (kind == OperationKind.ControlSurfaceSetup)
            {
                return T("Configuring ControlSurface...", "Configurando ControlSurface...");
            }
            if (kind == OperationKind.Uninstall)
            {
                return T("Uninstalling Albert...", "Desinstalando o Albert...");
            }
            if (kind == OperationKind.ClosingPremiere)
            {
                return T("Closing Adobe Premiere Pro...", "Encerrando o Adobe Premiere Pro...");
            }
            return T("Installing Albert...", "Instalando o Albert...");
        }

        private static string SafeGetBundledVersion()
        {
            try
            {
                string ver = InstallerEngine.GetBundledVersion();
                return string.IsNullOrEmpty(ver) ? "0.0.0" : ver;
            }
            catch
            {
                return "0.0.0";
            }
        }

        private static string FormatVersionTag(string version)
        {
            if (string.IsNullOrEmpty(version))
            {
                return "v0.0.0";
            }
            if (version.StartsWith("v", StringComparison.OrdinalIgnoreCase))
            {
                return version;
            }
            return "v" + version;
        }

        private static Style ParseStyle(string xaml)
        {
            return (Style)XamlReader.Parse(xaml);
        }

        // === Runtime XAML ControlTemplates (C# 5, DynamicResource-aware) ===

        private static string BuildAdobePrimaryBtnStyleXaml()
        {
            return
                "<Style xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' " +
                "xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='{x:Type Button}'>" +
                "<Setter Property='Background' Value='{DynamicResource AccentBrush}'/>" +
                "<Setter Property='Foreground' Value='#FFFFFF'/>" +
                "<Setter Property='FontSize' Value='12.5'/>" +
                "<Setter Property='FontWeight' Value='SemiBold'/>" +
                "<Setter Property='MinWidth' Value='126'/>" +
                "<Setter Property='Padding' Value='26,8,26,8'/>" +
                "<Setter Property='Cursor' Value='Hand'/>" +
                "<Setter Property='BorderThickness' Value='0'/>" +
                "<Setter Property='Template'>" +
                "<Setter.Value>" +
                "<ControlTemplate TargetType='{x:Type Button}'>" +
                "<Border x:Name='bd' Background='{TemplateBinding Background}' CornerRadius='4' Padding='{TemplateBinding Padding}'>" +
                "<ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>" +
                "</Border>" +
                "<ControlTemplate.Triggers>" +
                "<Trigger Property='IsMouseOver' Value='True'><Setter TargetName='bd' Property='Background' Value='{DynamicResource AccentHoverBrush}'/></Trigger>" +
                "<Trigger Property='IsPressed' Value='True'><Setter TargetName='bd' Property='Background' Value='{DynamicResource AccentPressedBrush}'/></Trigger>" +
                "<Trigger Property='IsEnabled' Value='False'><Setter TargetName='bd' Property='Opacity' Value='0.45'/></Trigger>" +
                "</ControlTemplate.Triggers>" +
                "</ControlTemplate>" +
                "</Setter.Value>" +
                "</Setter>" +
                "</Style>";
        }

        private static string BuildAdobeDangerBtnStyleXaml()
        {
            return
                "<Style xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' " +
                "xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='{x:Type Button}'>" +
                "<Setter Property='Background' Value='{DynamicResource DestructiveSolidBrush}'/>" +
                "<Setter Property='Foreground' Value='#FFFFFF'/>" +
                "<Setter Property='FontSize' Value='12.5'/>" +
                "<Setter Property='FontWeight' Value='SemiBold'/>" +
                "<Setter Property='MinWidth' Value='126'/>" +
                "<Setter Property='Padding' Value='26,8,26,8'/>" +
                "<Setter Property='Cursor' Value='Hand'/>" +
                "<Setter Property='BorderThickness' Value='0'/>" +
                "<Setter Property='Template'>" +
                "<Setter.Value>" +
                "<ControlTemplate TargetType='{x:Type Button}'>" +
                "<Border x:Name='bd' Background='{TemplateBinding Background}' CornerRadius='4' Padding='{TemplateBinding Padding}'>" +
                "<ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>" +
                "</Border>" +
                "<ControlTemplate.Triggers>" +
                "<Trigger Property='IsMouseOver' Value='True'><Setter TargetName='bd' Property='Background' Value='{DynamicResource DestructiveSolidHoverBrush}'/></Trigger>" +
                "<Trigger Property='IsPressed' Value='True'><Setter TargetName='bd' Property='Background' Value='{DynamicResource DestructiveSolidPressedBrush}'/></Trigger>" +
                "<Trigger Property='IsEnabled' Value='False'><Setter TargetName='bd' Property='Opacity' Value='0.45'/></Trigger>" +
                "</ControlTemplate.Triggers>" +
                "</ControlTemplate>" +
                "</Setter.Value>" +
                "</Setter>" +
                "</Style>";
        }

        private static string BuildAdobeSecondaryBtnStyleXaml()
        {
            return
                "<Style xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' " +
                "xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='{x:Type Button}'>" +
                "<Setter Property='Background' Value='{DynamicResource CardSurfaceBrush}'/>" +
                "<Setter Property='Foreground' Value='{DynamicResource TextPrimaryBrush}'/>" +
                "<Setter Property='BorderBrush' Value='{DynamicResource InputBorderBrush}'/>" +
                "<Setter Property='BorderThickness' Value='1'/>" +
                "<Setter Property='FontSize' Value='11.5'/>" +
                "<Setter Property='FontWeight' Value='SemiBold'/>" +
                "<Setter Property='Padding' Value='12,6,12,6'/>" +
                "<Setter Property='Cursor' Value='Hand'/>" +
                "<Setter Property='Template'>" +
                "<Setter.Value>" +
                "<ControlTemplate TargetType='{x:Type Button}'>" +
                "<Border x:Name='bd' Background='{TemplateBinding Background}' BorderBrush='{TemplateBinding BorderBrush}' BorderThickness='{TemplateBinding BorderThickness}' CornerRadius='3' Padding='{TemplateBinding Padding}'>" +
                "<ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>" +
                "</Border>" +
                "<ControlTemplate.Triggers>" +
                "<Trigger Property='IsMouseOver' Value='True'><Setter TargetName='bd' Property='Background' Value='{DynamicResource PillSurfaceBrush}'/><Setter TargetName='bd' Property='BorderBrush' Value='{DynamicResource InputBorderHoverBrush}'/></Trigger>" +
                "<Trigger Property='IsPressed' Value='True'><Setter TargetName='bd' Property='Background' Value='{DynamicResource PillHoverBrush}'/></Trigger>" +
                "<Trigger Property='IsEnabled' Value='False'><Setter TargetName='bd' Property='Opacity' Value='0.45'/></Trigger>" +
                "</ControlTemplate.Triggers>" +
                "</ControlTemplate>" +
                "</Setter.Value>" +
                "</Setter>" +
                "</Style>";
        }

        private static string BuildHeaderLinkBtnStyleXaml()
        {
            return
                "<Style xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' " +
                "xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='{x:Type Button}'>" +
                "<Setter Property='Background' Value='Transparent'/>" +
                "<Setter Property='Foreground' Value='#B8B8C4'/>" +
                "<Setter Property='FontSize' Value='11.5'/>" +
                "<Setter Property='FontWeight' Value='Medium'/>" +
                "<Setter Property='Padding' Value='6,4,6,4'/>" +
                "<Setter Property='Cursor' Value='Hand'/>" +
                "<Setter Property='BorderThickness' Value='0'/>" +
                "<Setter Property='Template'>" +
                "<Setter.Value>" +
                "<ControlTemplate TargetType='{x:Type Button}'>" +
                "<Border x:Name='bd' Background='Transparent' Padding='{TemplateBinding Padding}'>" +
                "<ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>" +
                "</Border>" +
                "<ControlTemplate.Triggers>" +
                "<Trigger Property='IsMouseOver' Value='True'><Setter Property='Foreground' Value='#FFFFFF'/></Trigger>" +
                "<Trigger Property='IsEnabled' Value='False'><Setter TargetName='bd' Property='Opacity' Value='0.4'/></Trigger>" +
                "</ControlTemplate.Triggers>" +
                "</ControlTemplate>" +
                "</Setter.Value>" +
                "</Setter>" +
                "</Style>";
        }

        private static string BuildInlineLinkBtnStyleXaml()
        {
            return
                "<Style xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' " +
                "xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='{x:Type Button}'>" +
                "<Setter Property='Background' Value='Transparent'/>" +
                "<Setter Property='Foreground' Value='{DynamicResource AccentBrush}'/>" +
                "<Setter Property='FontSize' Value='11.5'/>" +
                "<Setter Property='FontWeight' Value='Medium'/>" +
                "<Setter Property='Padding' Value='2,1,2,1'/>" +
                "<Setter Property='Cursor' Value='Hand'/>" +
                "<Setter Property='BorderThickness' Value='0'/>" +
                "<Setter Property='Template'>" +
                "<Setter.Value>" +
                "<ControlTemplate TargetType='{x:Type Button}'>" +
                "<Border x:Name='bd' Background='Transparent' Padding='{TemplateBinding Padding}'>" +
                "<ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>" +
                "</Border>" +
                "<ControlTemplate.Triggers>" +
                "<Trigger Property='IsMouseOver' Value='True'><Setter Property='Foreground' Value='{DynamicResource AccentHoverBrush}'/></Trigger>" +
                "<Trigger Property='IsEnabled' Value='False'><Setter TargetName='bd' Property='Opacity' Value='0.4'/></Trigger>" +
                "</ControlTemplate.Triggers>" +
                "</ControlTemplate>" +
                "</Setter.Value>" +
                "</Setter>" +
                "</Style>";
        }

        private static string BuildChromeUtilityBtnStyleXaml()
        {
            return
                "<Style xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' " +
                "xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='{x:Type Button}'>" +
                "<Setter Property='Width' Value='28'/>" +
                "<Setter Property='Height' Value='24'/>" +
                "<Setter Property='Background' Value='Transparent'/>" +
                "<Setter Property='Cursor' Value='Hand'/>" +
                "<Setter Property='BorderThickness' Value='0'/>" +
                "<Setter Property='Template'>" +
                "<Setter.Value>" +
                "<ControlTemplate TargetType='{x:Type Button}'>" +
                "<Border x:Name='bd' Background='{TemplateBinding Background}' CornerRadius='3'>" +
                "<ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>" +
                "</Border>" +
                "<ControlTemplate.Triggers>" +
                "<Trigger Property='IsMouseOver' Value='True'><Setter TargetName='bd' Property='Background' Value='{DynamicResource ChromeHoverBrush}'/></Trigger>" +
                "<Trigger Property='IsPressed' Value='True'><Setter TargetName='bd' Property='Background' Value='{DynamicResource ChromePressedBrush}'/></Trigger>" +
                "<Trigger Property='IsEnabled' Value='False'><Setter TargetName='bd' Property='Opacity' Value='0.38'/></Trigger>" +
                "</ControlTemplate.Triggers>" +
                "</ControlTemplate>" +
                "</Setter.Value>" +
                "</Setter>" +
                "</Style>";
        }

        private static string BuildChromeCloseBtnStyleXaml()
        {
            return
                "<Style xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' " +
                "xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='{x:Type Button}'>" +
                "<Setter Property='Width' Value='28'/>" +
                "<Setter Property='Height' Value='24'/>" +
                "<Setter Property='Background' Value='Transparent'/>" +
                "<Setter Property='Foreground' Value='{DynamicResource TextSecondaryBrush}'/>" +
                "<Setter Property='Cursor' Value='Hand'/>" +
                "<Setter Property='BorderThickness' Value='0'/>" +
                "<Setter Property='Template'>" +
                "<Setter.Value>" +
                "<ControlTemplate TargetType='{x:Type Button}'>" +
                "<Border x:Name='bd' Background='{TemplateBinding Background}' CornerRadius='3'>" +
                "<Path x:Name='glyph' Data='" + IconClosePath + "' Width='10' Height='10' Stretch='Uniform' Stroke='{TemplateBinding Foreground}' StrokeThickness='1.35' StrokeStartLineCap='Round' StrokeEndLineCap='Round'/>" +
                "</Border>" +
                "<ControlTemplate.Triggers>" +
                "<Trigger Property='IsMouseOver' Value='True'><Setter TargetName='bd' Property='Background' Value='#E81123'/><Setter TargetName='glyph' Property='Stroke' Value='#FFFFFF'/></Trigger>" +
                "<Trigger Property='IsPressed' Value='True'><Setter TargetName='bd' Property='Background' Value='#C50F1F'/><Setter TargetName='glyph' Property='Stroke' Value='#FFFFFF'/></Trigger>" +
                "<Trigger Property='IsEnabled' Value='False'><Setter TargetName='bd' Property='Opacity' Value='0.38'/></Trigger>" +
                "</ControlTemplate.Triggers>" +
                "</ControlTemplate>" +
                "</Setter.Value>" +
                "</Setter>" +
                "</Style>";
        }

        private static string BuildSplitFolderBtnStyleXaml()
        {
            return
                "<Style xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' " +
                "xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='{x:Type Button}'>" +
                "<Setter Property='Background' Value='Transparent'/>" +
                "<Setter Property='Cursor' Value='Hand'/>" +
                "<Setter Property='BorderThickness' Value='0'/>" +
                "<Setter Property='Template'>" +
                "<Setter.Value>" +
                "<ControlTemplate TargetType='{x:Type Button}'>" +
                "<Border x:Name='bd' Background='{TemplateBinding Background}' CornerRadius='0,2,2,0'>" +
                "<ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>" +
                "</Border>" +
                "<ControlTemplate.Triggers>" +
                "<Trigger Property='IsMouseOver' Value='True'><Setter TargetName='bd' Property='Background' Value='{DynamicResource ComboItemHoverBrush}'/></Trigger>" +
                "<Trigger Property='IsPressed' Value='True'><Setter TargetName='bd' Property='Background' Value='{DynamicResource PillSurfaceBrush}'/></Trigger>" +
                "<Trigger Property='IsEnabled' Value='False'><Setter TargetName='bd' Property='Opacity' Value='0.45'/></Trigger>" +
                "</ControlTemplate.Triggers>" +
                "</ControlTemplate>" +
                "</Setter.Value>" +
                "</Setter>" +
                "</Style>";
        }

        private static string BuildAdobeComboBoxStyleXaml()
        {
            return
                "<Style xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' " +
                "xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='{x:Type ComboBox}'>" +
                "<Setter Property='Foreground' Value='{DynamicResource TextPrimaryBrush}'/>" +
                "<Setter Property='FontSize' Value='12'/>" +
                "<Setter Property='SnapsToDevicePixels' Value='True'/>" +
                "<Setter Property='Cursor' Value='Hand'/>" +
                "<Setter Property='Template'>" +
                "<Setter.Value>" +
                "<ControlTemplate TargetType='{x:Type ComboBox}'>" +
                "<Grid>" +
                "<ToggleButton x:Name='ToggleButton' Focusable='False' ClickMode='Press' IsChecked='{Binding IsDropDownOpen, Mode=TwoWay, RelativeSource={RelativeSource TemplatedParent}}'>" +
                "<ToggleButton.Template>" +
                "<ControlTemplate TargetType='{x:Type ToggleButton}'>" +
                "<Border x:Name='bd' Background='{DynamicResource InputBgBrush}' BorderBrush='{DynamicResource InputBorderBrush}' BorderThickness='1' CornerRadius='3'>" +
                "<Grid>" +
                "<Grid.ColumnDefinitions><ColumnDefinition Width='*'/><ColumnDefinition Width='1'/><ColumnDefinition Width='32'/></Grid.ColumnDefinitions>" +
                "<Border Grid.Column='1' Background='{DynamicResource InputDividerBrush}'/>" +
                "<Path Grid.Column='2' Data='M 0,0 L 4.5,4.5 L 9,0' Width='9' Height='5' Stretch='Uniform' Stroke='{DynamicResource TextSecondaryBrush}' StrokeThickness='1.4' StrokeStartLineCap='Round' StrokeEndLineCap='Round' StrokeLineJoin='Round' HorizontalAlignment='Center' VerticalAlignment='Center'/>" +
                "</Grid>" +
                "</Border>" +
                "<ControlTemplate.Triggers>" +
                "<Trigger Property='IsMouseOver' Value='True'><Setter TargetName='bd' Property='BorderBrush' Value='{DynamicResource InputBorderHoverBrush}'/></Trigger>" +
                "<Trigger Property='IsChecked' Value='True'><Setter TargetName='bd' Property='BorderBrush' Value='{DynamicResource AccentBrush}'/></Trigger>" +
                "</ControlTemplate.Triggers>" +
                "</ControlTemplate>" +
                "</ToggleButton.Template>" +
                "</ToggleButton>" +
                "<ContentPresenter x:Name='ContentSite' IsHitTestVisible='False' Content='{TemplateBinding SelectionBoxItem}' ContentTemplate='{TemplateBinding SelectionBoxItemTemplate}' ContentTemplateSelector='{TemplateBinding ItemTemplateSelector}' Margin='11,0,38,0' VerticalAlignment='Center' HorizontalAlignment='Left'/>" +
                "<Popup x:Name='Popup' Placement='Bottom' IsOpen='{TemplateBinding IsDropDownOpen}' AllowsTransparency='True' Focusable='False' PopupAnimation='Slide'>" +
                "<Grid x:Name='DropDown' SnapsToDevicePixels='True' MinWidth='{TemplateBinding ActualWidth}' MaxHeight='{TemplateBinding MaxDropDownHeight}'>" +
                "<Border x:Name='DropDownBorder' Background='{DynamicResource InputBgBrush}' BorderBrush='{DynamicResource InputBorderBrush}' BorderThickness='1' CornerRadius='3' Margin='0,2,0,0'>" +
                "<ScrollViewer Margin='0,3,0,3' SnapsToDevicePixels='True'>" +
                "<StackPanel IsItemsHost='True' KeyboardNavigation.DirectionalNavigation='Contained'/>" +
                "</ScrollViewer>" +
                "</Border>" +
                "</Grid>" +
                "</Popup>" +
                "</Grid>" +
                "<ControlTemplate.Triggers>" +
                "<Trigger Property='IsEnabled' Value='False'><Setter Property='Opacity' Value='0.5'/></Trigger>" +
                "</ControlTemplate.Triggers>" +
                "</ControlTemplate>" +
                "</Setter.Value>" +
                "</Setter>" +
                "</Style>";
        }

        private static string BuildAdobeComboItemStyleXaml()
        {
            return
                "<Style xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' " +
                "xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='{x:Type ComboBoxItem}'>" +
                "<Setter Property='Foreground' Value='{DynamicResource TextPrimaryBrush}'/>" +
                "<Setter Property='Background' Value='Transparent'/>" +
                "<Setter Property='FontSize' Value='12'/>" +
                "<Setter Property='Padding' Value='11,7,11,7'/>" +
                "<Setter Property='Cursor' Value='Hand'/>" +
                "<Setter Property='Template'>" +
                "<Setter.Value>" +
                "<ControlTemplate TargetType='{x:Type ComboBoxItem}'>" +
                "<Border x:Name='bd' Background='{TemplateBinding Background}' Padding='{TemplateBinding Padding}'>" +
                "<ContentPresenter HorizontalAlignment='Left' VerticalAlignment='Center'/>" +
                "</Border>" +
                "<ControlTemplate.Triggers>" +
                "<Trigger Property='IsHighlighted' Value='True'><Setter TargetName='bd' Property='Background' Value='{DynamicResource ComboItemHoverBrush}'/></Trigger>" +
                "<Trigger Property='IsSelected' Value='True'><Setter TargetName='bd' Property='Background' Value='{DynamicResource AccentSoftBrush}'/><Setter Property='FontWeight' Value='SemiBold'/></Trigger>" +
                "</ControlTemplate.Triggers>" +
                "</ControlTemplate>" +
                "</Setter.Value>" +
                "</Setter>" +
                "</Style>";
        }

        private static string BuildAdobeCheckBoxStyleXaml()
        {
            return
                "<Style xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' " +
                "xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='{x:Type CheckBox}'>" +
                "<Setter Property='Foreground' Value='{DynamicResource TextPrimaryBrush}'/>" +
                "<Setter Property='FontSize' Value='11.5'/>" +
                "<Setter Property='Cursor' Value='Hand'/>" +
                "<Setter Property='Template'>" +
                "<Setter.Value>" +
                "<ControlTemplate TargetType='{x:Type CheckBox}'>" +
                "<Grid VerticalAlignment='Center'>" +
                "<Grid.ColumnDefinitions>" +
                "<ColumnDefinition Width='Auto'/>" +
                "<ColumnDefinition Width='*'/>" +
                "</Grid.ColumnDefinitions>" +
                "<Border x:Name='box' Grid.Column='0' Width='15' Height='15' CornerRadius='3' Background='{DynamicResource CheckBoxBgBrush}' BorderBrush='{DynamicResource CheckBoxBorderBrush}' BorderThickness='1.2' Margin='0,1,8,0' VerticalAlignment='Top'>" +
                "<Path x:Name='check' Data='M 3,7.5 L 6,10.5 L 11.5,4.2' Stroke='#FFFFFF' StrokeThickness='1.8' StrokeStartLineCap='Round' StrokeEndLineCap='Round' StrokeLineJoin='Round' Visibility='Collapsed'/>" +
                "</Border>" +
                "<ContentPresenter Grid.Column='1' VerticalAlignment='Center'/>" +
                "</Grid>" +
                "<ControlTemplate.Triggers>" +
                "<Trigger Property='IsChecked' Value='True'>" +
                "<Setter TargetName='box' Property='Background' Value='{DynamicResource AccentBrush}'/>" +
                "<Setter TargetName='box' Property='BorderBrush' Value='{DynamicResource AccentBrush}'/>" +
                "<Setter TargetName='check' Property='Visibility' Value='Visible'/>" +
                "</Trigger>" +
                "<Trigger Property='IsMouseOver' Value='True'>" +
                "<Setter TargetName='box' Property='BorderBrush' Value='{DynamicResource AccentHoverBrush}'/>" +
                "</Trigger>" +
                "<Trigger Property='IsEnabled' Value='False'>" +
                "<Setter Property='Opacity' Value='0.5'/>" +
                "</Trigger>" +
                "</ControlTemplate.Triggers>" +
                "</ControlTemplate>" +
                "</Setter.Value>" +
                "</Setter>" +
                "</Style>";
        }

        private static string BuildAdobeProgressBarStyleXaml()
        {
            return
                "<Style xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' " +
                "xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='{x:Type ProgressBar}'>" +
                "<Setter Property='Template'>" +
                "<Setter.Value>" +
                "<ControlTemplate TargetType='{x:Type ProgressBar}'>" +
                "<Grid x:Name='TemplateRoot' SnapsToDevicePixels='True'>" +
                "<Border Background='{DynamicResource ProgressTrackBrush}' CornerRadius='3'/>" +
                "<Border x:Name='PART_Track' CornerRadius='3'>" +
                "<Border x:Name='PART_Indicator' HorizontalAlignment='Left' Background='{TemplateBinding Foreground}' CornerRadius='3'/>" +
                "</Border>" +
                "</Grid>" +
                "</ControlTemplate>" +
                "</Setter.Value>" +
                "</Setter>" +
                "</Style>";
        }

        private static string BuildSlimScrollBarStyleXaml()
        {
            return
                "<Style xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' " +
                "xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='{x:Type ScrollBar}'>" +
                "<Setter Property='Width' Value='6'/>" +
                "<Setter Property='MinWidth' Value='6'/>" +
                "<Setter Property='Background' Value='Transparent'/>" +
                "<Setter Property='Template'>" +
                "<Setter.Value>" +
                "<ControlTemplate TargetType='{x:Type ScrollBar}'>" +
                "<Track x:Name='PART_Track' IsDirectionReversed='True'>" +
                "<Track.Thumb>" +
                "<Thumb>" +
                "<Thumb.Template>" +
                "<ControlTemplate TargetType='{x:Type Thumb}'>" +
                "<Border x:Name='thumb' Background='{DynamicResource ScrollThumbBrush}' CornerRadius='3' Margin='1'/>" +
                "<ControlTemplate.Triggers>" +
                "<Trigger Property='IsMouseOver' Value='True'><Setter TargetName='thumb' Property='Background' Value='{DynamicResource ScrollThumbHoverBrush}'/></Trigger>" +
                "</ControlTemplate.Triggers>" +
                "</ControlTemplate>" +
                "</Thumb.Template>" +
                "</Thumb>" +
                "</Track.Thumb>" +
                "</Track>" +
                "</ControlTemplate>" +
                "</Setter.Value>" +
                "</Setter>" +
                "</Style>";
        }

        private static string BuildThemeToolTipStyleXaml()
        {
            return
                "<Style xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' " +
                "xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='{x:Type ToolTip}'>" +
                "<Setter Property='Background' Value='{DynamicResource ToolTipBgBrush}'/>" +
                "<Setter Property='Foreground' Value='{DynamicResource TextPrimaryBrush}'/>" +
                "<Setter Property='BorderBrush' Value='{DynamicResource ToolTipBorderBrush}'/>" +
                "<Setter Property='BorderThickness' Value='1'/>" +
                "<Setter Property='Padding' Value='9,5,9,5'/>" +
                "<Setter Property='FontSize' Value='11'/>" +
                "</Style>";
        }

        private sealed class DiagRow
        {
            public TextBlock TitleText;
            public TextBlock DetailText;
            public TextBlock ExtraText;
            public Ellipse StatusDot;
            public TextBlock StatusText;
        }
    }
}
