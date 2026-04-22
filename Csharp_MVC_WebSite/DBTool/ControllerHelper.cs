using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Web;
using System.Web.Mvc;

namespace Csharp_MVC_WebSite.DBTool
{
    public class ControllerHelper
    {
        public static List<string> GetAllController() {

            Assembly assembly = Assembly.GetExecutingAssembly();
            var controllerBaseType = typeof(Controller);
            Type baseType = typeof(Controller);
            List<string > controllerNames = new List<string>();
            foreach (Type type in assembly.GetTypes()) {
                if (type.IsSubclassOf(baseType)) {
                    controllerNames.Add(type.Name.Replace("Controller", ""));
                }
            
            }

            return controllerNames;

        }

        public static List<string> GetAllActionNames(string controllerName)
        {
            var controllerType = Type.GetType($"Csharp_MVC_WebSite.Controllers.{controllerName}Controller");
            var methods = controllerType.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
                .Where(m => typeof(ActionResult).IsAssignableFrom(m.ReturnType));

            var actionNames = methods.Select(m => m.Name).ToList();

            return actionNames;
        }

    }
}