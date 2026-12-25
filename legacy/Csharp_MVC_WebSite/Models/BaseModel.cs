using System;
using System.Collections.Generic;
using System.Data;
using System.Linq;
using System.Reflection;
using System.Web;

namespace Csharp_MVC_WebSite.Models
{
    public class BaseModel
    {

        public virtual void SetValueFromDataRow(DataRow dr) 
        {
            /*
            注意,只有public 欄位可以使用proerty,否則會撈不到
            */
            var infos = this.GetType().GetProperties();
            foreach (PropertyInfo info in infos) {

                if ( dr.Table.Columns.Contains(info.Name))
                {
                    object o = dr[info.Name];

                    if (o.GetType() == typeof(DBNull))
                    {
                        continue;
                    }

                    try {
                        Type t = info.PropertyType;

                        if (t == typeof(DateTime)) {
                            DateTime time = DateTime.Parse(o.ToString());
                            info.SetValue(this, time);
                        }
                        else
                        {
                            var value = Convert.ChangeType(o, t);
                            info.SetValue(this, o);

                        }

                        

                    } 
                    catch (Exception ex) { 
                        Console.WriteLine(ex.Message);
                    }                 
                }     
            }
        }
    }
}